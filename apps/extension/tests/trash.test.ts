import { tokenTime } from "../src/background/api";
import { ItemNotFoundError } from "../src/background/items";
import { ACCOUNT, FIXTURE_ITEMS, FakeServer } from "./fakeServer";
import { newStack, resetBrowser, type Stack } from "./helpers";

const LOGIN = FIXTURE_ITEMS.find((item) => item.item_type === "login")!;
const DAY = 24 * 60 * 60;

let server: FakeServer;
let stack: Stack;
let now: number;

beforeEach(async () => {
  resetBrowser();
  now = Date.UTC(2026, 11, 2);
  server = new FakeServer();
  for (const item of FIXTURE_ITEMS) server.seed(item);
  stack = await device();
});

/** A browser signed in to the account, with everything the server has. */
async function device(): Promise<Stack> {
  const made = newStack(server, { now: () => now });
  await made.session.signIn(ACCOUNT.email, ACCOUNT.password);
  await made.items.loadIndex();
  await made.sync.syncNow();
  return made;
}

const names = (of: Stack) => of.items.list().map((entry) => entry.name).sort();
const trashed = async (of: Stack) => (await of.items.listTrash()).map((entry) => entry.name);

/** Signs the device in again, so it holds a token that says `time`. */
async function syncAt(of: Stack, time: number): Promise<void> {
  server.time = time;
  server.expireAccessTokens();
  await of.sync.syncNow();
}

describe("the trash", () => {
  it("holds an item apart from the rest until it is restored, here and on other devices", async () => {
    const other = await device();
    await stack.items.moveToTrash(LOGIN.id);
    expect(names(stack)).toEqual(["Corporate Visa", "deploy"]);
    expect(stack.index.get(LOGIN.id)).toBeUndefined();
    expect(await stack.items.listTrash()).toMatchObject([{ id: LOGIN.id, days_left: 30, trashed_at: now / 1000 }]);

    await stack.sync.syncNow();
    expect(server.items.get(LOGIN.id)!.deleted).toBe(false); // the server cannot tell
    await other.sync.syncNow();
    expect(await trashed(other)).toEqual(["AWS Root Console"]);
    expect(names(other)).toHaveLength(2);

    await other.items.restore(LOGIN.id);
    await other.sync.syncNow();
    await stack.sync.syncNow();
    expect(names(stack)).toHaveLength(3);
    expect(await trashed(stack)).toEqual([]);
    expect(await stack.items.view(LOGIN.id)).toMatchObject({ password: "hunter2-hunter2", from_a_newer_app: { keep: true } });
  });

  it("deletes for good only what is in it", async () => {
    await expect(stack.items.removeForever(LOGIN.id)).rejects.toThrow(ItemNotFoundError);
    await expect(stack.items.restore(LOGIN.id)).rejects.toThrow(ItemNotFoundError);
    const local = await stack.items.create({ type: "note", name: "scratch", content: "x" });
    await stack.sync.syncNow();
    await stack.items.moveToTrash(LOGIN.id);
    await stack.items.moveToTrash(local);

    await stack.items.removeForever(local);
    expect(await trashed(stack)).toEqual(["AWS Root Console"]);
    expect(await stack.items.emptyTrash()).toBe(1);
    expect(await trashed(stack)).toEqual([]);
    expect(names(stack)).toHaveLength(2);
    await stack.sync.syncNow();
    expect(server.items.get(LOGIN.id)!.deleted).toBe(true);
    expect(server.items.get(local)!.deleted).toBe(true);
  });

  it("is cleared after 30 days by the server's clock, whatever this device's clock says", async () => {
    now = 1000; // a clock stuck in 1970: by its date the item is long due
    await stack.items.moveToTrash(LOGIN.id);
    await stack.sync.syncNow();
    const since = server.stampOf(LOGIN.id);

    await syncAt(stack, since + 60);
    await syncAt(stack, since + 29 * DAY);
    now = Date.UTC(2090, 0, 1);
    await stack.sync.syncNow();
    expect(stack.index.trash()).toHaveLength(1);

    await syncAt(stack, since + 30 * DAY);
    expect(stack.index.trash()).toHaveLength(0);
    expect(names(stack)).toHaveLength(2);
    await stack.sync.syncNow();
    expect(server.items.get(LOGIN.id)!.deleted).toBe(true);
  });

  it("is left alone when the server does not say the time", async () => {
    await stack.items.moveToTrash(LOGIN.id);
    await stack.sync.syncNow();
    now = Date.UTC(2090, 0, 1);
    await stack.sync.syncNow();
    expect(stack.index.trash()).toHaveLength(1);
    expect(tokenTime("not-a-token")).toBeNull();
    expect(tokenTime(`a.${btoa(JSON.stringify({ iat: "x" }))}.b`)).toBeNull();
    expect(tokenTime(`a.${btoa(JSON.stringify({ iat: 5 }))}.b`)).toBe(5);
  });

  it("gives way to a newer edit made elsewhere, and an edit here outlives the trash elsewhere", async () => {
    const other = await device();
    await other.items.update(LOGIN.id, { username: "edited-elsewhere" });
    await other.sync.syncNow();
    server.offline = true;
    await stack.items.moveToTrash(LOGIN.id);
    server.offline = false;
    expect((await stack.sync.syncNow()).conflicts).toBe(0);
    expect(names(stack)).toEqual(["AWS Root Console", "Corporate Visa", "deploy"]);
    expect(stack.index.trash()).toHaveLength(0);

    await stack.items.moveToTrash(LOGIN.id);
    await stack.sync.syncNow();
    server.offline = true;
    await other.items.update(LOGIN.id, { username: "edited again" });
    server.offline = false;
    expect((await other.sync.syncNow()).conflicts).toBe(1);
    expect(names(other)).toContain("AWS Root Console (conflict copy)");
    expect(await trashed(other)).toEqual(["AWS Root Console"]);
  });

  it("names the SSH hosts that need a login", async () => {
    const host = (name: string, id: string) => ({
      type: "ssh_host", name, hostname: "10.0.0.5", port: 22, username: "deploy", auth: { method: "password", login_item_id: id },
    });
    await stack.items.create(host("prod", LOGIN.id));
    await stack.items.create(host("other", "another-login"));
    expect(await stack.items.usedBy(LOGIN.id)).toEqual(["prod"]);
  });
});

describe("old passwords", () => {
  it("are kept by date when a password changes, and shown one at a time", async () => {
    await stack.items.update(LOGIN.id, { password: "second" });
    now += 60_000;
    await stack.items.update(LOGIN.id, { password: "third" });

    const view = await stack.items.view(LOGIN.id);
    const history = view.password_history as { changed_at: number }[];
    expect(history).toEqual([{ changed_at: now / 1000 }, { changed_at: now / 1000 - 60 }]);
    expect(JSON.stringify([view, stack.items.list()])).not.toMatch(/hunter2|second/);
    expect(await stack.items.oldPassword(LOGIN.id, history[0]!.changed_at)).toBe("second");
    expect(await stack.items.oldPassword(LOGIN.id, history[1]!.changed_at)).toBe("hunter2-hunter2");
    await expect(stack.items.oldPassword(LOGIN.id, 5)).rejects.toBeTruthy();

    await stack.items.clearOldPasswords(LOGIN.id);
    expect(await stack.items.view(LOGIN.id)).not.toHaveProperty("password_history");
    expect(await stack.items.view(LOGIN.id)).toMatchObject({ password: "third" });

    await stack.session.lock();
    await expect(stack.items.oldPassword(LOGIN.id, now / 1000)).rejects.toMatchObject({ code: "locked" });
  });

  it("cannot be written by an edit", async () => {
    await expect(stack.items.update(LOGIN.id, { password_history: [] })).rejects.toBeTruthy();
    await expect(stack.items.update(LOGIN.id, { trashed_at: 5 })).rejects.toBeTruthy();
  });
});
