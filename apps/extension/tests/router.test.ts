import { FILL_TOKEN_LIFETIME_MS, Router } from "../src/background/router";
import { ACCOUNT, FIXTURE_ITEMS, FakeServer } from "./fakeServer";
import { loadTestCore, newStack, resetBrowser, type Stack } from "./helpers";

const RUNTIME_ID = "myvault-test-id";
const BASE = "chrome-extension://myvault-test-id/";
const LOGIN = FIXTURE_ITEMS.find((item) => item.item_type === "login")!;
const CARD = FIXTURE_ITEMS.find((item) => item.item_type === "card")!;
const SSH = FIXTURE_ITEMS.find((item) => item.item_type === "ssh_key")!;

// What the browser reports for each kind of caller.
const popup = { id: RUNTIME_ID, url: `${BASE}popup.html` };
const inlineMenu = (tabId = 7) => ({ id: RUNTIME_ID, url: `${BASE}inline-menu.html`, tab: { id: tabId }, frameId: 3 });
const page = (url: string, tabId = 7, frameId = 0) => ({ id: RUNTIME_ID, url, tab: { id: tabId }, frameId });
const other = { id: "some-other-extension", url: "chrome-extension://some-other-extension/x.html" };
const nobody = {};

let stack: Stack;
let router: Router;
let clock: number;
let loginUrl: string; // an address the fixture login is saved for

beforeEach(async () => {
  resetBrowser();
  clock = 1_000_000;
  const server = new FakeServer();
  for (const item of FIXTURE_ITEMS) server.seed(item);
  stack = newStack(server, { now: () => clock });
  await stack.session.signIn(ACCOUNT.email, ACCOUNT.password);
  await stack.items.loadIndex();
  await stack.sync.syncNow();
  router = new Router({
    core: loadTestCore,
    runtimeId: RUNTIME_ID,
    extensionBase: BASE,
    session: stack.session,
    items: stack.items,
    index: stack.index,
    sync: stack.sync,
    now: () => clock,
  });
  const entry = stack.items.list().find((e) => e.id === LOGIN.id)!;
  loginUrl = entry.urls[0]!;
});

const ask = (message: unknown, sender: object) => router.handle(message, sender as never);

describe("who may talk to the vault", () => {
  it("lets the popup do vault things", async () => {
    const list = await ask({ type: "list" }, popup);
    expect(list).toMatchObject({ ok: true });
    expect((list as { data: unknown[] }).data).toHaveLength(3);
    const view = await ask({ type: "view", id: LOGIN.id }, popup);
    expect(view).toMatchObject({ ok: true, data: { password: "hunter2-hunter2" } });
  });

  it("refuses every vault message from a web page", async () => {
    const sender = page(loginUrl);
    for (const message of [
      { type: "list" },
      { type: "matches", url: loginUrl },
      { type: "view", id: LOGIN.id },
      { type: "totp", id: LOGIN.id },
      { type: "create", fields: { type: "note", name: "x", content: "y" } },
      { type: "update", id: LOGIN.id, edit: { password: "x" } },
      { type: "remove", id: LOGIN.id },
      { type: "unlock", password: "x" },
      { type: "lock" },
      { type: "sign_out" },
      { type: "get_settings" },
      { type: "set_settings", settings: { autoLockMinutes: 0 } },
      { type: "sync_now" },
      { type: "mint_fill_token", itemId: LOGIN.id, frameId: 0 },
    ]) {
      expect(await ask(message, sender)).toEqual({ ok: false, error: "forbidden" });
    }
    expect(stack.session.status().state).toBe("unlocked");
    expect(await stack.store.all()).toHaveLength(3);
  });

  it("refuses other extensions and senders with no identity", async () => {
    expect(await ask({ type: "list" }, other)).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "list" }, nobody)).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "list" }, { id: RUNTIME_ID })).toEqual({ ok: false, error: "forbidden" });
  });

  it("is not fooled by a page whose address merely looks like ours", async () => {
    const lookalike = { id: RUNTIME_ID, url: `https://evil.test/${BASE}popup.html`, tab: { id: 7 }, frameId: 0 };
    expect(await ask({ type: "list" }, lookalike)).toEqual({ ok: false, error: "forbidden" });
    const sameIdOtherHost = { id: RUNTIME_ID, url: "chrome-extension://myvault-test-idx/popup.html" };
    expect(await ask({ type: "list" }, sameIdOtherHost)).toEqual({ ok: false, error: "forbidden" });
  });

  it("rejects malformed messages", async () => {
    for (const bad of [null, undefined, 5, "list", {}, { type: 5 }, { type: "nope" }]) {
      expect(await ask(bad, popup)).toMatchObject({ ok: false });
    }
  });

  it("reports a locked vault to the popup without leaking anything", async () => {
    await stack.session.lock();
    expect(await ask({ type: "list" }, popup)).toEqual({ ok: false, error: "locked" });
    expect(await ask({ type: "view", id: LOGIN.id }, popup)).toEqual({ ok: false, error: "locked" });
  });
});

describe("what a web page may ask", () => {
  it("learns only whether the vault is locked and how many logins fit its own address", async () => {
    const reply = await ask({ type: "frame_context" }, page(loginUrl));
    expect(reply).toEqual({ ok: true, data: { state: "unlocked", matches: 1 } });
    const elsewhere = await ask({ type: "frame_context" }, page("https://unrelated.test/"));
    expect(elsewhere).toEqual({ ok: true, data: { state: "unlocked", matches: 0 } });
    expect(JSON.stringify(reply)).not.toContain("hunter2");
  });

  it("learns nothing but the lock state while locked", async () => {
    await stack.session.lock();
    expect(await ask({ type: "frame_context" }, page(loginUrl))).toEqual({ ok: true, data: { state: "locked", matches: 0 } });
  });

  it("ignores a url or origin put in the message: the browser's word is the one used", async () => {
    const reply = await ask({ type: "frame_context", url: loginUrl, origin: new URL(loginUrl).origin }, page("https://unrelated.test/"));
    expect(reply).toEqual({ ok: true, data: { state: "unlocked", matches: 0 } });
  });

  it("keeps a captured login for the tab, with the origin from the sender", async () => {
    await ask(
      { type: "capture_submit", username: "bob", password: "pw", origin: "https://spoofed.test" },
      page("https://shop.test/login", 9),
    );
    expect(router.captures.get(9)).toMatchObject({ origin: "https://shop.test", username: "bob", password: "pw" });
    expect(await ask({ type: "capture_submit", username: 1, password: "x" }, page("https://shop.test/", 9))).toEqual({
      ok: false,
      error: "bad_message",
    });
  });

  it("never gets an item by asking for it", async () => {
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: "" }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "fill_request", itemId: LOGIN.id }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("filling", () => {
  async function token(itemId = LOGIN.id, frameId = 0): Promise<string> {
    const reply = await ask({ type: "mint_fill_token", itemId, frameId }, inlineMenu());
    return (reply as { data: { token: string } }).data.token;
  }

  it("gives the login to the frame the person clicked in, once", async () => {
    const t = await token();
    const reply = await ask({ type: "fill_request", itemId: LOGIN.id, token: t }, page(loginUrl));
    expect(reply).toEqual({ ok: true, data: { username: expect.any(String), password: "hunter2-hunter2" } });
    // The same token does not work twice.
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: t }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("refuses a page that is not the one the login belongs to, and burns the token", async () => {
    const t = await token();
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: t }, page("https://phisher.test/"))).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: t }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("refuses a lookalike address and a plain-http copy of the page", async () => {
    const host = new URL(loginUrl).hostname;
    for (const url of [`https://${host}.evil.test/`, `http://${host}/`]) {
      const t = await token();
      expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: t }, page(url))).toEqual({ ok: false, error: "forbidden" });
    }
  });

  it("refuses another tab, another frame, or a different item", async () => {
    const t1 = await token();
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: t1 }, page(loginUrl, 8))).toEqual({ ok: false, error: "forbidden" });
    const t2 = await token(LOGIN.id, 0);
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: t2 }, page(loginUrl, 7, 5))).toEqual({ ok: false, error: "forbidden" });
    const t3 = await token();
    expect(await ask({ type: "fill_request", itemId: CARD.id, token: t3 }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("lets a token expire", async () => {
    const t = await token();
    clock += FILL_TOKEN_LIFETIME_MS + 1;
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: t }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("will not hand out a card or an SSH key as a login", async () => {
    for (const id of [CARD.id, SSH.id]) {
      const t = await token(id);
      expect(await ask({ type: "fill_request", itemId: id, token: t }, page("https://anything.test/"))).toEqual({ ok: false, error: "forbidden" });
    }
  });

  it("only an iframe inside a web page can create a token, not the popup or a script of the page", async () => {
    expect(await ask({ type: "mint_fill_token", itemId: LOGIN.id, frameId: 0 }, popup)).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "mint_fill_token", itemId: LOGIN.id, frameId: 0 }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("does not fill once locked", async () => {
    const t = await token();
    await stack.session.lock();
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: t }, page(loginUrl))).toMatchObject({ ok: false });
  });
});

describe("tools for the editor", () => {
  it("makes a password and says how strong the options are", async () => {
    const options = { length: 20, uppercase: true, lowercase: true, digits: true, symbols: false };
    const reply = (await ask({ type: "generate_password", options }, popup)) as { ok: true; data: { password: string; bits: number } };
    expect(reply.data.password).toHaveLength(20);
    expect(reply.data.bits).toBeGreaterThan(100);
  });

  it("rejects impossible options", async () => {
    const none = { length: 20, uppercase: false, lowercase: false, digits: false, symbols: false };
    expect(await ask({ type: "generate_password", options: none }, popup)).toMatchObject({ ok: false });
  });

  it("scores a typed password", async () => {
    const weak = (await ask({ type: "password_strength", password: "abc" }, popup)) as { data: { bits: number } };
    const strong = (await ask({ type: "password_strength", password: "k9#Lq2!vXz8@Rw4m" }, popup)) as { data: { bits: number } };
    expect(strong.data.bits).toBeGreaterThan(weak.data.bits);
  });

  it("checks a one-time secret and returns its stored form", async () => {
    expect(await ask({ type: "check_totp", secret: "jbsw y3dp ehpk 3pxp" }, popup)).toEqual({ ok: true, data: { secret: "JBSWY3DPEHPK3PXP" } });
    expect(await ask({ type: "check_totp", secret: "not a secret!" }, popup)).toEqual({ ok: false, error: "invalid_totp" });
  });

  it("reports bad item details as one code, and a page cannot use any of it", async () => {
    expect(await ask({ type: "create", fields: { type: "login", name: "" } }, popup)).toEqual({ ok: false, error: "invalid_item" });
    expect(await ask({ type: "generate_password", options: {} }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "check_totp", secret: "x" }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("settings from the popup", () => {
  it("keeps only known settings with valid values", async () => {
    const reply = await ask(
      { type: "set_settings", settings: { autoLockMinutes: -5, matchMode: "everything", lockOnSystemLock: false, evil: "x" } },
      popup,
    );
    expect(reply).toMatchObject({ ok: true, data: { autoLockMinutes: 15, matchMode: "base_domain", lockOnSystemLock: false } });
    expect((reply as { data: object }).data).not.toHaveProperty("evil");
  });
});
