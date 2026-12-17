// The vault session: who is signed in, whether the vault is open, and the Vault Key.
//
// The Vault Key lives in the WebAssembly module (a `Session`). To survive the browser
// stopping an idle background worker, a copy is kept in `storage.session`, which is
// memory-only: it is never written to disk and is cleared when the browser exits.
// `storage.local` holds only what the server also holds (KDF params, the wrapped Vault
// Key) plus the refresh token wrapped under the Vault Key. Nothing there can open the
// vault without the master password.
import { browser } from "wxt/browser";

import { ApiError, type Api, type KdfParamsJson, type TokenResponse } from "./api";
import type { Core } from "./core";
import { getSettings } from "./settings";

export type SessionErrorCode =
  | "no_account" // the server has no account for this email
  | "invalid_credentials" // email or password refused by the server
  | "wrong_password" // the password does not open the cached vault key
  | "network" // the server could not be reached
  | "server" // the server answered with an error
  | "revoked" // this device was signed out elsewhere (for example a password change)
  | "locked" // the vault is locked
  | "not_signed_in";

export class SessionError extends Error {
  constructor(readonly code: SessionErrorCode) {
    super(code);
    this.name = "SessionError";
  }
}

export type SessionStatus = {
  state: "signed_out" | "locked" | "unlocked";
  email: string | null;
};

type Sealed = { ciphertext: string; nonce: string };

export type AccountRecord = {
  email: string;
  deviceId: string;
  kdf: KdfParamsJson;
  wrappedVaultKey: string;
  wrappedNonce: string;
  /** The refresh token, wrapped under the Vault Key. */
  refresh: Sealed;
};

type UnlockRecord = { vaultKey: string; accessToken: string | null };

type VaultCore = ReturnType<Core["Session"]["from_key"]>;

const ACCOUNT_KEY = "account";
const UNLOCK_KEY = "unlock";
export const AUTO_LOCK_ALARM = "auto-lock";
const UNLOCK_REFRESH_TIMEOUT_MS = 4_000;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

type Deps = {
  api: Api;
  core: () => Promise<Core>;
  deviceName: string;
};

export class VaultSession {
  private vault: VaultCore | null = null;
  private accessToken: string | null = null;
  private account: AccountRecord | null = null;
  private refreshing: Promise<string> | null = null;
  private readonly onLockListeners = new Set<() => void>();
  private readonly onUnlockListeners = new Set<() => void | Promise<void>>();
  private readonly onSignOutListeners = new Set<() => void | Promise<void>>();

  constructor(private readonly deps: Deps) {}

  /** Loads the account, and reopens the vault if the browser kept the key in memory. */
  async restore(): Promise<void> {
    const stored = await browser.storage.local.get(ACCOUNT_KEY);
    this.account = (stored[ACCOUNT_KEY] as AccountRecord | undefined) ?? null;
    if (!this.account || this.vault) return;
    const unlock = (await browser.storage.session.get(UNLOCK_KEY))[UNLOCK_KEY] as UnlockRecord | undefined;
    if (!unlock) return;
    try {
      const core = await this.deps.core();
      this.vault = core.Session.from_key(fromBase64(unlock.vaultKey));
      this.accessToken = unlock.accessToken;
    } catch {
      await browser.storage.session.remove(UNLOCK_KEY);
      return;
    }
    for (const listener of this.onUnlockListeners) await listener();
  }

  status(): SessionStatus {
    return {
      state: !this.account ? "signed_out" : this.vault ? "unlocked" : "locked",
      email: this.account?.email ?? null,
    };
  }

  /** The unlocked vault, for the code that encrypts and decrypts items. */
  unlocked(): VaultCore {
    if (!this.vault) throw new SessionError("locked");
    return this.vault;
  }

  /** Called whenever the vault becomes open: after sign-in, unlock, or a worker restart. */
  onUnlock(listener: () => void | Promise<void>): () => void {
    this.onUnlockListeners.add(listener);
    return () => this.onUnlockListeners.delete(listener);
  }

  onLock(listener: () => void): () => void {
    this.onLockListeners.add(listener);
    return () => this.onLockListeners.delete(listener);
  }

  /** Called when the account is removed from this browser; clear anything account-bound. */
  onSignOut(listener: () => void | Promise<void>): () => void {
    this.onSignOutListeners.add(listener);
    return () => this.onSignOutListeners.delete(listener);
  }

  /** First sign-in on this browser: asks the server, so it needs the network. */
  async signIn(email: string, password: string): Promise<void> {
    const core = await this.deps.core();
    const address = normalizeEmail(email);

    let kdf: KdfParamsJson | null;
    try {
      kdf = (await this.deps.api.prelogin(address)).kdf_params;
    } catch (error) {
      throw this.fromApiError(error);
    }
    if (!kdf) throw new SessionError("no_account");

    const pending = core.PendingUnlock.derive(password, JSON.stringify(kdf));
    let tokens: TokenResponse;
    try {
      tokens = await this.deps.api.login(address, pending.auth_key(), this.deps.deviceName);
    } catch (error) {
      pending.free();
      if (error instanceof ApiError && error.status === 401) throw new SessionError("invalid_credentials");
      throw this.fromApiError(error);
    }
    if (!tokens.wrapped_vault_key || !tokens.wrapped_nonce) {
      pending.free();
      throw new SessionError("server");
    }

    const accountKdf = tokens.kdf_params ?? kdf;
    let vault: VaultCore;
    try {
      vault = pending.open(tokens.wrapped_vault_key, tokens.wrapped_nonce, accountKdf.version);
    } catch {
      throw new SessionError("wrong_password");
    } finally {
      pending.free();
    }

    this.account = {
      email: address,
      deviceId: tokens.device_id,
      kdf: accountKdf,
      wrappedVaultKey: tokens.wrapped_vault_key,
      wrappedNonce: tokens.wrapped_nonce,
      refresh: JSON.parse(vault.wrap_refresh_token(tokens.refresh_token)) as Sealed,
    };
    await browser.storage.local.set({ [ACCOUNT_KEY]: this.account });
    await this.open(vault, tokens.access_token);
  }

  /**
   * Opens the vault with the master password from what this browser already has, so it
   * works offline. Then it renews the access token; if the server says this device was
   * signed out (a password change elsewhere), the account is removed from this browser.
   */
  async unlock(password: string): Promise<void> {
    const account = this.account;
    if (!account) throw new SessionError("not_signed_in");
    if (this.vault) return;
    const core = await this.deps.core();

    const pending = core.PendingUnlock.derive(password, JSON.stringify(account.kdf));
    let vault: VaultCore;
    try {
      vault = pending.open(account.wrappedVaultKey, account.wrappedNonce, account.kdf.version);
    } catch {
      throw new SessionError("wrong_password");
    } finally {
      pending.free();
    }
    await this.open(vault, null);

    try {
      await this.refreshAccess(UNLOCK_REFRESH_TIMEOUT_MS);
    } catch (error) {
      if (error instanceof SessionError && error.code === "revoked") throw error;
      // Offline or the server is down: stay unlocked, sync tries again later.
    }
  }

  private async open(vault: VaultCore, accessToken: string | null): Promise<void> {
    this.vault = vault;
    this.accessToken = accessToken;
    await this.persistUnlock();
    await this.touch();
    for (const listener of this.onUnlockListeners) await listener();
  }

  private async persistUnlock(): Promise<void> {
    if (!this.vault) return;
    const record: UnlockRecord = {
      vaultKey: toBase64(this.vault.export_key()),
      accessToken: this.accessToken,
    };
    await browser.storage.session.set({ [UNLOCK_KEY]: record });
  }

  /** Closes the vault and forgets the key. The account stays so the password unlocks it. */
  async lock(): Promise<void> {
    this.vault?.free();
    this.vault = null;
    this.accessToken = null;
    this.refreshing = null;
    await browser.storage.session.remove(UNLOCK_KEY);
    await browser.alarms.clear(AUTO_LOCK_ALARM);
    for (const listener of this.onLockListeners) listener();
  }

  /** Signs this device out of the server (if it can) and removes the account from the browser. */
  async signOut(): Promise<void> {
    const token = this.accessToken;
    if (token) {
      try {
        await this.deps.api.logout(token);
      } catch {
        // Offline: the server keeps this device until the user removes it from the list.
      }
    }
    await this.wipe();
  }

  private async wipe(): Promise<void> {
    await this.lock();
    this.account = null;
    await browser.storage.local.remove(ACCOUNT_KEY);
    for (const listener of this.onSignOutListeners) await listener();
  }

  /** Restarts the idle timer. Call on any user activity. */
  async touch(): Promise<void> {
    if (!this.vault) return;
    const { autoLockMinutes } = await getSettings();
    if (autoLockMinutes > 0) {
      await browser.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: autoLockMinutes });
    } else {
      await browser.alarms.clear(AUTO_LOCK_ALARM);
    }
  }

  /** The computer locked or went idle: lock the vault too, if the user wants that. */
  async handleIdleState(state: "active" | "idle" | "locked"): Promise<void> {
    if (state === "locked" && (await getSettings()).lockOnSystemLock) await this.lock();
  }

  async handleAlarm(name: string): Promise<void> {
    if (name === AUTO_LOCK_ALARM) await this.lock();
  }

  /** The current access token, renewing it first if there is none. */
  async token(): Promise<string> {
    this.unlocked();
    return this.accessToken ?? this.refreshAccess();
  }

  /** Runs a server call with the access token, renewing it once if the server says it expired. */
  async authorized<T>(call: (token: string) => Promise<T>): Promise<T> {
    const token = await this.token();
    try {
      return await call(token);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
    }
    return call(await this.refreshAccess());
  }

  /**
   * Trades the refresh token for a new access token. The server rotates the refresh
   * token every time, so calls share one request and the new token is stored (wrapped)
   * before anyone uses it.
   */
  refreshAccess(timeoutMs?: number): Promise<string> {
    this.refreshing ??= this.doRefresh(timeoutMs).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(timeoutMs?: number): Promise<string> {
    const vault = this.unlocked();
    const account = this.account;
    if (!account) throw new SessionError("not_signed_in");

    const token = vault.unwrap_refresh_token(account.refresh.ciphertext, account.refresh.nonce);
    let tokens: TokenResponse;
    try {
      tokens = await this.deps.api.refresh(token, { timeoutMs });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await this.wipe();
        throw new SessionError("revoked");
      }
      throw this.fromApiError(error);
    }
    if (this.vault !== vault) throw new SessionError("locked");

    this.account = { ...account, refresh: JSON.parse(vault.wrap_refresh_token(tokens.refresh_token)) as Sealed };
    await browser.storage.local.set({ [ACCOUNT_KEY]: this.account });
    this.accessToken = tokens.access_token;
    await this.persistUnlock();
    return tokens.access_token;
  }

  private fromApiError(error: unknown): SessionError {
    if (error instanceof SessionError) return error;
    return new SessionError(error instanceof ApiError && error.status === 0 ? "network" : "server");
  }
}
