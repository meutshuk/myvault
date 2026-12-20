import { fakeBrowser } from "wxt/testing/fake-browser";

import { ApiError } from "../src/background/api";
import { AUTO_LOCK_ALARM, SessionError, type AccountRecord } from "../src/background/session";
import { updateSettings } from "../src/background/settings";
import { ACCOUNT, FakeServer } from "./fakeServer";
import { newSession, resetBrowser } from "./helpers";

let server: FakeServer;

beforeEach(() => {
  resetBrowser();
  server = new FakeServer();
});

async function storedAccount(): Promise<AccountRecord> {
  return (await fakeBrowser.storage.local.get("account")).account as AccountRecord;
}

async function everythingStored(): Promise<string> {
  const local = await fakeBrowser.storage.local.get(null);
  return JSON.stringify(local);
}

describe("signing in", () => {
  it("opens the vault and stores only what the server holds, plus a wrapped refresh token", async () => {
    const session = newSession(server);
    await session.signIn(" Me@Example.com ", ACCOUNT.password);

    expect(session.status()).toEqual({ state: "unlocked", email: "me@example.com" });
    expect(session.unlocked()).toBeTruthy();

    const stored = await everythingStored();
    // Nothing that could open the vault is on disk: no password, no Vault Key.
    expect(stored).not.toContain(ACCOUNT.password);
    expect(stored).not.toContain(ACCOUNT.vaultKeyHex);
    const account = await storedAccount();
    expect(account.wrappedVaultKey).toBe(ACCOUNT.wrappedVaultKey);
    expect(account.refresh.ciphertext).toBeTruthy();
    expect(stored).not.toContain("refresh-1");
  });

  it("refuses a wrong password at the server and stores nothing", async () => {
    const session = newSession(server);
    await expect(session.signIn(ACCOUNT.email, "not the password")).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect(session.status().state).toBe("signed_out");
    expect(await everythingStored()).toBe("{}");
  });

  it("says when there is no account for the email", async () => {
    const session = newSession(server);
    await expect(session.signIn("nobody@example.com", "x")).rejects.toMatchObject({ code: "no_account" });
  });

  it("says when the server cannot be reached", async () => {
    server.offline = true;
    await expect(newSession(server).signIn(ACCOUNT.email, ACCOUNT.password)).rejects.toMatchObject({
      code: "network",
    });
  });
});

describe("locking and unlocking", () => {
  it("lock forgets the key, and the password opens it again without the network", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    await session.lock();

    expect(session.status().state).toBe("locked");
    expect(() => session.unlocked()).toThrow(SessionError);
    expect((await fakeBrowser.storage.session.get("unlock")).unlock).toBeUndefined();

    server.offline = true;
    await session.unlock(ACCOUNT.password);
    expect(session.status().state).toBe("unlocked");
  });

  it("a wrong password does not unlock", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    await session.lock();
    await expect(session.unlock("nope nope nope")).rejects.toMatchObject({ code: "wrong_password" });
    expect(session.status().state).toBe("locked");
  });

  it("tells listeners when the vault locks", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    const listener = vi.fn();
    session.onLock(listener);
    await session.lock();
    expect(listener).toHaveBeenCalledOnce();
  });
});

describe("a restarted background worker", () => {
  it("reopens from the memory-only key without asking for the password", async () => {
    const first = newSession(server);
    await first.signIn(ACCOUNT.email, ACCOUNT.password);

    // The browser stopped the worker: a new object, the same storage.
    const second = newSession(server);
    await second.restore();
    expect(second.status()).toEqual({ state: "unlocked", email: ACCOUNT.email });
    expect(await second.token()).toBeTruthy();
  });

  it("stays locked after a browser restart, which clears storage.session", async () => {
    const first = newSession(server);
    await first.signIn(ACCOUNT.email, ACCOUNT.password);
    await fakeBrowser.storage.session.clear();

    const second = newSession(server);
    await second.restore();
    expect(second.status().state).toBe("locked");
  });
});

describe("auto-lock", () => {
  it("sets a timer from the setting and locks when it rings", async () => {
    await updateSettings({ autoLockMinutes: 5 });
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);

    const alarm = await fakeBrowser.alarms.get(AUTO_LOCK_ALARM);
    expect(alarm).toBeTruthy();

    await session.handleAlarm(AUTO_LOCK_ALARM);
    expect(session.status().state).toBe("locked");
    expect(await fakeBrowser.alarms.get(AUTO_LOCK_ALARM)).toBeUndefined();
  });

  it("has no timer when set to lock only when the browser exits", async () => {
    await updateSettings({ autoLockMinutes: 0 });
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    expect(await fakeBrowser.alarms.get(AUTO_LOCK_ALARM)).toBeUndefined();
  });

  it("ignores other alarms", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    await session.handleAlarm("something-else");
    expect(session.status().state).toBe("unlocked");
  });
});

describe("system lock", () => {
  it("locks when the computer locks, if the setting is on", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    await session.handleIdleState("idle");
    expect(session.status().state).toBe("unlocked");
    await session.handleIdleState("locked");
    expect(session.status().state).toBe("locked");
  });

  it("stays unlocked when the user turned that off", async () => {
    await updateSettings({ lockOnSystemLock: false });
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    await session.handleIdleState("locked");
    expect(session.status().state).toBe("unlocked");
  });
});

describe("access and refresh tokens", () => {
  it("renews an expired access token once and keeps the new refresh token wrapped", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    const before = (await storedAccount()).refresh;

    server.expireAccessTokens();
    const result = await session.authorized(async (token) => {
      const response = await server.fetch("http://sync.test/api/v1/items", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new ApiError(response.status, null);
      return response.status;
    });
    expect(result).toBe(200);
    expect(server.calls.filter((call) => call === "POST /auth/refresh")).toHaveLength(1);

    const after = (await storedAccount()).refresh;
    expect(after).not.toEqual(before);
    expect(JSON.stringify(after)).not.toContain("refresh-");
  });

  it("shares one request between simultaneous renewals", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    server.calls.length = 0;
    const [a, b, c] = await Promise.all([session.refreshAccess(), session.refreshAccess(), session.refreshAccess()]);
    expect(new Set([a, b, c]).size).toBe(1);
    expect(server.calls.filter((call) => call === "POST /auth/refresh")).toHaveLength(1);
  });

  it("signs the account out of this browser when the server revoked the device", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    await session.lock();

    server.revokeDevices();
    await expect(session.unlock(ACCOUNT.password)).rejects.toMatchObject({ code: "revoked" });
    expect(session.status()).toEqual({ state: "signed_out", email: null });
    expect(await everythingStored()).toBe("{}");
  });
});

describe("signing out", () => {
  it("revokes the device, clears everything and tells listeners to clear their data", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    const cleared = vi.fn();
    session.onSignOut(cleared);

    await session.signOut();
    expect(server.calls).toContain("POST /auth/logout");
    expect(session.status().state).toBe("signed_out");
    expect(await everythingStored()).toBe("{}");
    expect((await fakeBrowser.storage.session.get(null))).toEqual({});
    expect(cleared).toHaveBeenCalledOnce();
  });

  it("still signs out locally when the server is unreachable", async () => {
    const session = newSession(server);
    await session.signIn(ACCOUNT.email, ACCOUNT.password);
    server.offline = true;
    await session.signOut();
    expect(session.status().state).toBe("signed_out");
  });
});
