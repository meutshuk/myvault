import { ApiError, listItems, login, prelogin, putItem, refresh } from "../lib/api";
import {
  decryptItem,
  deriveAuthKey,
  deriveMasterKey,
  encryptItem,
  unwrapVaultKey,
} from "../lib/crypto";
import { matchesDomain, normalizeLoginUrl } from "../lib/domain";
import type {
  DecryptedLogin,
  ExtensionMessage,
  ExtensionResponse,
  LoginPayload,
  PendingLogin,
  RawItem,
  VaultStatus,
} from "../lib/types";

// In-memory zeroized-on-lock session state
let vaultKey: Uint8Array | null = null;
let cachedLogins: DecryptedLogin[] = [];
let userEmail: string | null = null;
let accessToken: string | null = null;
let refreshToken: string | null = null;
let serverUrl: string = "http://127.0.0.1:8000";
const pendingLogins = new Map<number, PendingLogin>();

// Load remembered serverUrl and email if chrome.storage is available
if (typeof chrome !== "undefined" && chrome.storage?.local) {
  chrome.storage.local.get(["serverUrl", "rememberedEmail"], (result) => {
    if (result.serverUrl) serverUrl = result.serverUrl as string;
    if (result.rememberedEmail) userEmail = result.rememberedEmail as string;
  });
}

function resetAutoLock() {
  if (typeof chrome !== "undefined" && chrome.alarms) {
    chrome.alarms.clear("auto-lock", () => {
      chrome.alarms.create("auto-lock", { delayInMinutes: 15 });
    });
  }
}

export function lockVault(): void {
  if (vaultKey) {
    vaultKey.fill(0);
    vaultKey = null;
  }
  cachedLogins = [];
  accessToken = null;
  refreshToken = null;
  pendingLogins.clear();
  if (typeof chrome !== "undefined" && chrome.alarms) {
    chrome.alarms.clear("auto-lock");
    chrome.alarms.clear("sync-vault");
  }
}

export async function syncVault(): Promise<ExtensionResponse<{ count: number }>> {
  if (!vaultKey || !serverUrl) {
    return { ok: false, error: "Vault locked" };
  }

  try {
    let rawItems: RawItem[];
    try {
      if (!accessToken && refreshToken) {
        const ref = await refresh(serverUrl, refreshToken);
        accessToken = ref.access_token;
      }
      if (!accessToken) {
        return { ok: false, error: "Unauthenticated" };
      }
      rawItems = await listItems(serverUrl, accessToken);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401 && refreshToken) {
        const ref = await refresh(serverUrl, refreshToken);
        accessToken = ref.access_token;
        rawItems = await listItems(serverUrl, accessToken);
      } else {
        throw err;
      }
    }

    const logins: DecryptedLogin[] = [];
    for (const item of rawItems) {
      if (item.deleted || item.item_type !== "login") continue;
      try {
        const payload = await decryptItem<LoginPayload>(
          vaultKey,
          item.ciphertext,
          item.nonce,
          item.id,
          item.item_type
        );
        logins.push({
          id: item.id,
          name: payload.name,
          username: payload.username,
          password: payload.password,
          urls: payload.urls || [],
          notes: payload.notes || "",
          version: item.version,
          updated_at: item.updated_at,
        });
      } catch {
        // Ignore decryption failure for individual corrupt items
      }
    }

    cachedLogins = logins;
    return { ok: true, data: { count: cachedLogins.length } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Sync failed" };
  }
}

if (typeof chrome !== "undefined" && chrome.alarms) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "auto-lock") {
      lockVault();
    } else if (alarm.name === "sync-vault" && vaultKey) {
      void syncVault();
    }
  });
}

export async function handleMessage(
  message: ExtensionMessage,
  sender?: chrome.runtime.MessageSender
): Promise<ExtensionResponse> {
  resetAutoLock();
  const tabId = sender?.tab?.id ?? 0;

  switch (message.type) {
    case "GET_STATUS": {
      const status: VaultStatus = {
        unlocked: vaultKey !== null,
        email: userEmail,
        serverUrl,
        itemCount: cachedLogins.length,
      };
      return { ok: true, data: status };
    }

    case "LOCK": {
      lockVault();
      return { ok: true };
    }

    case "UNLOCK": {
      try {
        if (message.serverUrl) {
          serverUrl = message.serverUrl.replace(/\/+$/, "");
          if (typeof chrome !== "undefined" && chrome.storage?.local) {
            chrome.storage.local.set({ serverUrl });
          }
        }
        userEmail = message.email.trim().toLowerCase();

        // 1. Prelogin to get KDF params
        const pre = await prelogin(serverUrl, userEmail);
        if (!pre.kdf_params) {
          return { ok: false, error: "User not found or invalid KDF parameters" };
        }

        // 2. Derive master key and auth key
        const masterKey = await deriveMasterKey(message.masterPassword, pre.kdf_params);
        const authKey = await deriveAuthKey(masterKey);

        // 3. Authenticate with server
        const auth = await login(serverUrl, userEmail, authKey, "MyVault Browser Extension");
        accessToken = auth.access_token;
        refreshToken = auth.refresh_token;

        if (!auth.wrapped_vault_key || !auth.wrapped_nonce) {
          return { ok: false, error: "Server did not provide wrapped vault key" };
        }

        // 4. Unwrap vault key
        vaultKey = await unwrapVaultKey(
          masterKey,
          auth.wrapped_vault_key,
          auth.wrapped_nonce,
          auth.kdf_params?.version ?? 1
        );

        // Zeroize master key from JS memory
        masterKey.fill(0);

        // 5. Fetch and decrypt initial logins
        await syncVault();
        resetAutoLock();

        if (typeof chrome !== "undefined" && chrome.alarms) {
          chrome.alarms.create("sync-vault", { periodInMinutes: 1 });
        }

        if (typeof chrome !== "undefined" && chrome.storage?.local) {
          chrome.storage.local.set({ rememberedEmail: userEmail });
        }

        return { ok: true, data: { count: cachedLogins.length } };
      } catch (err: unknown) {
        lockVault();
        return { ok: false, error: err instanceof Error ? err.message : "Unlock failed" };
      }
    }

    case "GET_MATCHING_LOGINS": {
      if (!vaultKey) {
        return { ok: false, error: "Vault locked" };
      }
      const targetUrl = message.url;
      const matches = cachedLogins.filter((item) => {
        if (!item.urls || item.urls.length === 0) {
          return matchesDomain(item.name, targetUrl);
        }
        return item.urls.some((u) => matchesDomain(u, targetUrl));
      });
      return { ok: true, data: matches };
    }

    case "SEARCH_LOGINS": {
      if (!vaultKey) {
        return { ok: false, error: "Vault locked" };
      }
      const q = message.query.trim().toLowerCase();
      if (!q) {
        return { ok: true, data: cachedLogins };
      }
      const results = cachedLogins.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          item.username.toLowerCase().includes(q) ||
          item.urls.some((u) => u.toLowerCase().includes(q))
      );
      return { ok: true, data: results };
    }

    case "SAVE_LOGIN": {
      if (!vaultKey || !accessToken) {
        return { ok: false, error: "Vault locked or unauthenticated" };
      }
      try {
        const id = crypto.randomUUID();
        const normalizedUrl = normalizeLoginUrl(message.url);
        let hostname = message.name;
        if (!hostname) {
          try {
            hostname = new URL(
              normalizedUrl.startsWith("http") ? normalizedUrl : `https://${normalizedUrl}`
            ).hostname;
          } catch {
            hostname = normalizedUrl;
          }
        }
        const payload: LoginPayload = {
          type: "login",
          name: hostname,
          username: message.username,
          password: message.password,
          urls: [normalizedUrl],
          notes: "",
        };

        const enc = await encryptItem(vaultKey, payload, id, "login", 1);
        await putItem(serverUrl, accessToken, id, "login", enc.ciphertext, enc.nonce, null, false);

        const newLogin: DecryptedLogin = {
          id,
          name: payload.name,
          username: payload.username,
          password: payload.password,
          urls: payload.urls,
          notes: payload.notes,
          version: 1,
          updated_at: new Date().toISOString(),
        };
        cachedLogins.push(newLogin);
        pendingLogins.delete(tabId);

        return { ok: true, data: newLogin };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Failed to save login" };
      }
    }

    case "UPDATE_LOGIN": {
      if (!vaultKey || !accessToken) {
        return { ok: false, error: "Vault locked or unauthenticated" };
      }
      try {
        const idx = cachedLogins.findIndex((l) => l.id === message.id);
        if (idx === -1) {
          return { ok: false, error: "Login item not found" };
        }
        const existing = cachedLogins[idx];
        const payload: LoginPayload = {
          type: "login",
          name: existing.name,
          username: existing.username,
          password: message.password,
          urls: existing.urls,
          notes: existing.notes,
        };

        const enc = await encryptItem(vaultKey, payload, existing.id, "login", 1);
        const baseVersion = existing.version ?? 1;
        await putItem(serverUrl, accessToken, existing.id, "login", enc.ciphertext, enc.nonce, baseVersion, false);

        cachedLogins[idx] = {
          ...existing,
          password: message.password,
          version: baseVersion + 1,
          updated_at: new Date().toISOString(),
        };
        pendingLogins.delete(tabId);

        return { ok: true, data: cachedLogins[idx] };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Failed to update login" };
      }
    }

    case "SYNC": {
      return await syncVault();
    }

    case "RECORD_PENDING_LOGIN": {
      const pending: PendingLogin = {
        tabId,
        username: message.username,
        password: message.password,
        hostname: message.hostname,
        origin: message.origin,
        submittedUrl: message.url,
        actionType: message.actionType,
        existingId: message.existingId,
        timestamp: Date.now(),
      };
      pendingLogins.set(tabId, pending);
      return { ok: true, data: pending };
    }

    case "GET_PENDING_LOGIN": {
      const pending = pendingLogins.get(tabId);
      if (!pending) {
        return { ok: true, data: null };
      }
      if (Date.now() - pending.timestamp > 120_000) {
        pendingLogins.delete(tabId);
        return { ok: true, data: null };
      }
      if (
        sender?.tab?.url &&
        (sender.tab.url.startsWith("http://") || sender.tab.url.startsWith("https://")) &&
        !matchesDomain(pending.hostname, sender.tab.url)
      ) {
        return { ok: true, data: null };
      }
      return { ok: true, data: pending };
    }

    case "CLEAR_PENDING_LOGIN": {
      pendingLogins.delete(tabId);
      return { ok: true };
    }

    default:
      return { ok: false, error: "Unknown message type" };
  }
}

// Register Chrome runtime listener
if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    void handleMessage(request as ExtensionMessage, sender).then(sendResponse);
    return true; // async response
  });
}
