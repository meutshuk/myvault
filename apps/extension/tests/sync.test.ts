import { SessionError } from "../src/background/session";
import { CONFLICT_SUFFIX } from "../src/background/sync";
import { ACCOUNT, FIXTURE_ITEMS, FakeServer } from "./fakeServer";
import { newStack, resetBrowser, type Stack } from "./helpers";

let server: FakeServer;
let stack: Stack;

const LOGIN = FIXTURE_ITEMS.find((item) => item.item_type === "login")!;

beforeEach(async () => {
  resetBrowser();
  server = new FakeServer();
  stack = newStack(server);
});

async function signedIn(): Promise<Stack> {
  await stack.session.signIn(ACCOUNT.email, ACCOUNT.password);
  await stack.items.loadIndex();
  return stack;
}

function seedFixture(): void {
  for (const item of FIXTURE_ITEMS) server.seed(item);
}

/** Waits until the server has got a request, well before it answers a slow one. */
function sent(call: string): Promise<void> {
  return vi.waitFor(() => expect(server.calls).toContain(call), { interval: 2 });
}

describe("pulling", () => {
  it("reads every page, not just the first, and remembers where it got to", async () => {
    seedFixture();
    server.pageSize = 1; // three items, three pages
    await signedIn();
    const report = await stack.sync.syncNow();

    expect(report.pulled).toBe(3);
    expect(server.calls.filter((call) => call === "GET /items")).toHaveLength(4); // 3 pages + the empty one
    expect(stack.items.list().map((entry) => entry.name).sort()).toEqual(["AWS Root Console", "Corporate Visa", "deploy"]);
    expect(await stack.store.cursor()).toBeTruthy();
  });

  it("asks only for what changed since last time", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();
    server.calls.length = 0;

    const edit = JSON.parse(
      stack.session.unlocked().encrypt_patch(LOGIN.id, "login", LOGIN.ciphertext, LOGIN.nonce, JSON.stringify({ username: "new-user" }), 1.8e9),
    );
    server.seed({ id: LOGIN.id, item_type: "login", ...edit });
    const report = await stack.sync.syncNow();

    expect(report.pulled).toBe(1);
    expect(stack.items.list().find((e) => e.id === LOGIN.id)?.username).toBe("new-user");
  });

  it("removes an item the server deleted", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();
    expect(stack.items.list()).toHaveLength(3);

    server.seed(LOGIN, true);
    await stack.sync.syncNow();
    expect(stack.items.list().map((e) => e.id)).not.toContain(LOGIN.id);
  });

  it("keeps secrets out of the list it shows", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();
    const shown = JSON.stringify(stack.items.list());
    for (const secret of ["hunter2", "JBSWY3DPEHPK3PXP", "4111111111111111", "BEGIN PRIVATE KEY", "s3cret-passphrase"]) {
      expect(shown).not.toContain(secret);
    }
    expect(shown).toContain("1111"); // the last four card digits are for the row
  });
});

describe("pushing", () => {
  it("queues a new item while offline and sends it when the server is back", async () => {
    await signedIn();
    server.offline = true;
    const id = await stack.items.create({ type: "note", name: "Recovery codes", content: "abc" });

    const offline = await stack.sync.syncNow();
    expect(offline.offline).toBe(true);
    expect((await stack.sync.status()).pending).toBe(1);
    expect(stack.items.list().map((e) => e.name)).toContain("Recovery codes");

    server.offline = false;
    const online = await stack.sync.syncNow();
    expect(online.pushed).toBe(1);
    expect((await stack.sync.status()).pending).toBe(0);
    const onServer = server.items.get(id)!;
    expect(onServer.version).toBe(1);
    // Another device can read it with the same Vault Key.
    const shown = JSON.parse(stack.session.unlocked().view(id, "note", onServer.ciphertext, onServer.nonce));
    expect(shown.content).toBe("abc");
  });

  it("an edit keeps what it did not touch, including fields from a newer app", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();

    await stack.items.update(LOGIN.id, { password: "changed-password" });
    await stack.sync.syncNow();

    const onServer = server.items.get(LOGIN.id)!;
    expect(onServer.version).toBe(2);
    const shown = JSON.parse(stack.session.unlocked().view(LOGIN.id, "login", onServer.ciphertext, onServer.nonce));
    expect(shown.password).toBe("changed-password");
    expect(shown.totp).toBe("JBSWY3DPEHPK3PXP");
    expect(shown.favorite).toBe(true);
    expect(shown.from_a_newer_app).toEqual({ keep: true });
  });

  it("keeps a change made while the item's last version is on its way to the server", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();

    server.putDelayMs = 50;
    await stack.items.update(LOGIN.id, { password: "first-change" });
    const sending = stack.sync.syncNow();
    await sent(`PUT /items/${LOGIN.id}`);
    await stack.items.update(LOGIN.id, { password: "second-change" });
    await sending;

    expect((await stack.items.view(LOGIN.id)).password).toBe("second-change");
    expect((await stack.sync.status()).pending).toBe(1);
    await stack.sync.syncNow();
    const onServer = server.items.get(LOGIN.id)!;
    const shown = JSON.parse(stack.session.unlocked().view(LOGIN.id, "login", onServer.ciphertext, onServer.nonce));
    expect(shown.password).toBe("second-change");
    expect(stack.items.list()).toHaveLength(3); // and no conflict copy
  });

  it("a new item removed while it is on its way does not come back", async () => {
    await signedIn();
    server.putDelayMs = 50;
    const id = await stack.items.create({ type: "note", name: "scratch", content: "x" });
    const sending = stack.sync.syncNow();
    await sent(`PUT /items/${id}`);
    await stack.items.remove(id);
    await sending;

    expect(stack.items.list()).toHaveLength(0);
    await stack.sync.syncNow();
    expect(server.items.get(id)?.deleted).toBe(true);
    expect(stack.items.list()).toHaveLength(0);
  });

  it("the copy made for a conflict holds the change made while the server was answering", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();
    server.seed(LOGIN); // another device saved a newer version

    server.putDelayMs = 50;
    server.calls.length = 0;
    await stack.items.update(LOGIN.id, { password: "first-change" });
    const sending = stack.sync.syncNow();
    await sent(`PUT /items/${LOGIN.id}`);
    await stack.items.update(LOGIN.id, { password: "second-change" });
    await sending;

    const copy = stack.items.list().find((entry) => entry.name.endsWith(CONFLICT_SUFFIX))!;
    expect((await stack.items.view(copy.id)).password).toBe("second-change");
  });

  it("signing out while an item is on its way leaves nothing behind", async () => {
    await signedIn();
    server.putDelayMs = 50;
    const id = await stack.items.create({ type: "note", name: "scratch", content: "x" });
    const sending = stack.sync.syncNow().catch(() => {});
    await sent(`PUT /items/${id}`);
    await stack.session.signOut();
    await sending;
    expect(await stack.store.all()).toHaveLength(0);
  });

  it("refuses an invalid item before anything is stored", async () => {
    await signedIn();
    await expect(stack.items.create({ type: "login", name: "" })).rejects.toBeTruthy();
    expect(await stack.store.all()).toHaveLength(0);
  });

  it("sends a tombstone for a deleted item, and nothing for one the server never saw", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();

    server.offline = true;
    await stack.items.remove(LOGIN.id);
    const localOnly = await stack.items.create({ type: "note", name: "scratch", content: "x" });
    await stack.items.remove(localOnly);
    server.offline = false;
    server.calls.length = 0;
    await stack.sync.syncNow();

    expect(server.items.get(LOGIN.id)?.deleted).toBe(true);
    expect(server.calls.filter((call) => call.startsWith("PUT"))).toHaveLength(1);
    expect(server.items.has(localOnly)).toBe(false);
  });
});

describe("conflicts", () => {
  it("lets the server's version win and keeps the local edit as a conflict copy", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();

    // This device edits offline...
    server.offline = true;
    await stack.items.update(LOGIN.id, { password: "my-offline-edit" });
    server.offline = false;
    // ...while another device edited the same item and pushed first.
    const theirs = JSON.parse(
      stack.session.unlocked().encrypt_patch(LOGIN.id, "login", LOGIN.ciphertext, LOGIN.nonce, JSON.stringify({ password: "their-edit" }), 1.8e9),
    );
    server.seed({ id: LOGIN.id, item_type: "login", ...theirs });

    const report = await stack.sync.syncNow();
    expect(report.conflicts).toBe(1);

    // The server's copy is the item now.
    const original = await stack.items.view(LOGIN.id);
    expect(original.password).toBe("their-edit");
    // The local edit survives as its own item, and reached the server.
    const copyEntry = stack.items.list().find((e) => e.name.endsWith(CONFLICT_SUFFIX))!;
    expect(copyEntry.name).toBe(`AWS Root Console${CONFLICT_SUFFIX}`);
    const copy = await stack.items.view(copyEntry.id);
    expect(copy.password).toBe("my-offline-edit");
    expect(copy.from_a_newer_app).toEqual({ keep: true });
    expect(server.items.has(copyEntry.id)).toBe(true);
    expect((await stack.sync.status()).pending).toBe(0);
  });

  it("a local delete loses to a newer edit on the server, with no copy", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();

    server.offline = true;
    await stack.items.remove(LOGIN.id);
    server.offline = false;
    const theirs = JSON.parse(
      stack.session.unlocked().encrypt_patch(LOGIN.id, "login", LOGIN.ciphertext, LOGIN.nonce, JSON.stringify({ username: "kept" }), 1.8e9),
    );
    server.seed({ id: LOGIN.id, item_type: "login", ...theirs });

    const report = await stack.sync.syncNow();
    expect(report.conflicts).toBe(0);
    expect(stack.items.list().find((e) => e.id === LOGIN.id)?.username).toBe("kept");
  });
});

describe("sessions and failures", () => {
  it("renews an expired access token in the middle of a sync", async () => {
    seedFixture();
    await signedIn();
    server.expireAccessTokens();
    server.calls.length = 0;
    const report = await stack.sync.syncNow();
    expect(report.pulled).toBe(3);
    expect(server.calls).toContain("POST /auth/refresh");
  });

  it("joins a sync that is already running instead of starting another", async () => {
    seedFixture();
    await signedIn();
    server.calls.length = 0;
    await Promise.all([stack.sync.syncNow(), stack.sync.syncNow(), stack.sync.syncNow()]);
    expect(server.calls.filter((call) => call === "GET /items").length).toBeLessThanOrEqual(2);
  });

  it("a device the server signed out loses the account and every stored item", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();
    expect(await stack.store.all()).toHaveLength(3);

    server.expireAccessTokens();
    server.revokeDevices();
    await expect(stack.sync.syncNow()).rejects.toMatchObject({ code: "revoked" });
    expect(stack.session.status().state).toBe("signed_out");
    expect(await stack.store.all()).toHaveLength(0);
    expect(stack.index.list()).toHaveLength(0);
  });

  it("does not sync, view or edit while locked", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();
    await stack.session.lock();
    await expect(stack.sync.syncNow()).rejects.toBeInstanceOf(SessionError);
    expect(() => stack.items.list()).toThrow(SessionError);
    await expect(stack.items.view(LOGIN.id)).rejects.toBeInstanceOf(SessionError);
    await expect(stack.items.update(LOGIN.id, { password: "x" })).rejects.toBeInstanceOf(SessionError);
  });

  it("keeps only ciphertext at rest", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();
    const stored = JSON.stringify(await stack.store.all());
    for (const secret of ["hunter2", "AWS Root Console", "4111111111111111", "JBSWY3DPEHPK3PXP"]) {
      expect(stored).not.toContain(secret);
    }
  });
});

describe("one-time codes", () => {
  it("computes the code for a login in the core", async () => {
    seedFixture();
    await signedIn();
    await stack.sync.syncNow();
    const code = await stack.items.totp(LOGIN.id, 59);
    expect(code.code).toMatch(/^\d{6}$/);
    expect(code.period).toBe(30);
  });
});
