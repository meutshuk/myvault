import type { Mock } from "vitest";

import type { PushedMessage } from "../src/background/messages";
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
const inlineMenu = (tabId = 7, frameId = 3) => ({ id: RUNTIME_ID, url: `${BASE}inline-menu.html`, tab: { id: tabId }, frameId });
const rect = { x: 10, y: 10, width: 200, height: 30 };
const page = (url: string, tabId = 7, frameId = 0) => ({ id: RUNTIME_ID, url, tab: { id: tabId }, frameId });
const other = { id: "some-other-extension", url: "chrome-extension://some-other-extension/x.html" };
const nobody = {};

let stack: Stack;
let router: Router;
let clock: number;
let deliver: Mock<(tabId: number, frameId: number, message: PushedMessage) => Promise<void>>;
let loginUrl: string; // an address the fixture login is saved for

beforeEach(async () => {
  resetBrowser();
  clock = 1_000_000;
  deliver = vi.fn(async () => {}) as typeof deliver;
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
    deliver,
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
      { type: "menu_state" },
      { type: "menu_pick", itemId: LOGIN.id },
      { type: "menu_size", height: 100 },
      { type: "menu_close" },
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

describe("the inline menu and filling", () => {
  /** The page's content script opens the menu; the menu iframe's click picks an item. */
  async function pick(options: { itemId?: string; kind?: "login" | "otp" | "card"; pageUrl?: string; tab?: number; frame?: number } = {}) {
    const { itemId = LOGIN.id, kind = "login", pageUrl = loginUrl, tab = 7, frame = 0 } = options;
    await ask({ type: "open_menu", kind, rect }, page(pageUrl, tab, frame));
    await ask({ type: "menu_pick", itemId }, inlineMenu(tab));
    const call = deliver.mock.calls.at(-1);
    return call ? (call[2] as { token: string }).token : "";
  }
  const request = (token: string, sender: object, itemId = LOGIN.id) => ask({ type: "fill_request", itemId, token }, sender);

  it("lists only the logins for the page that opened the menu", async () => {
    await ask({ type: "open_menu", kind: "login", rect }, page(loginUrl));
    const reply = (await ask({ type: "menu_state" }, inlineMenu())) as { data: { items: { id: string }[]; host: string } };
    expect(reply.data.items.map((i) => i.id)).toEqual([LOGIN.id]);
    expect(reply.data.host).toBe(new URL(loginUrl).hostname);
  });

  it("lists cards for a checkout, and only logins with a code for a code field", async () => {
    await ask({ type: "open_menu", kind: "card", rect }, page("https://shop.test/pay"));
    const cards = (await ask({ type: "menu_state" }, inlineMenu())) as { data: { items: { id: string }[] } };
    expect(cards.data.items.map((i) => i.id)).toEqual([CARD.id]);
    await ask({ type: "open_menu", kind: "otp", rect }, page(loginUrl));
    const otp = (await ask({ type: "menu_state" }, inlineMenu())) as { data: { items: { id: string }[] } };
    expect(otp.data.items.map((i) => i.id)).toEqual([LOGIN.id]);
  });

  it("offers nothing until a page has opened it, and says only 'locked' while locked", async () => {
    expect(await ask({ type: "menu_state" }, inlineMenu())).toEqual({ ok: false, error: "forbidden" });
    await ask({ type: "open_menu", kind: "login", rect }, page(loginUrl));
    await stack.session.lock();
    expect(await ask({ type: "menu_state" }, inlineMenu())).toMatchObject({ ok: true, data: { state: "locked", items: [] } });
  });

  it("only our iframe inside a page can use the menu messages, not the popup or the page", async () => {
    await ask({ type: "open_menu", kind: "login", rect }, page(loginUrl));
    expect(await ask({ type: "menu_state" }, popup)).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "menu_state" }, { ...inlineMenu(), frameId: 0 })).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "menu_state" }, { id: RUNTIME_ID, url: `${BASE}popup.html`, tab: { id: 7 }, frameId: 3 })).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "menu_pick", itemId: LOGIN.id }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("the menu cannot choose which page it serves: another tab has no menu", async () => {
    await ask({ type: "open_menu", kind: "login", rect }, page(loginUrl, 7));
    expect(await ask({ type: "menu_state" }, inlineMenu(99))).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "menu_pick", itemId: LOGIN.id }, inlineMenu(99))).toEqual({ ok: false, error: "forbidden" });
    expect(deliver).not.toHaveBeenCalled();
  });

  it("gives the login to the frame that opened the menu, once", async () => {
    const token = await pick();
    expect(deliver).toHaveBeenCalledWith(7, 0, expect.objectContaining({ type: "fill", itemId: LOGIN.id, intent: "login" }));
    expect(await request(token, page(loginUrl))).toEqual({ ok: true, data: { kind: "login", username: expect.any(String), password: "hunter2-hunter2" } });
    expect(await request(token, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("fills in the frame that opened the menu, not the top page", async () => {
    const token = await pick({ frame: 4 });
    expect(deliver).toHaveBeenCalledWith(7, 4, expect.anything());
    expect(await request(token, page(loginUrl, 7, 0))).toEqual({ ok: false, error: "forbidden" });
  });

  it("refuses a page that is not the one the login belongs to, and burns the token", async () => {
    const token = await pick();
    expect(await request(token, page("https://phisher.test/"))).toEqual({ ok: false, error: "forbidden" });
    expect(await request(token, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("refuses a lookalike address and a plain-http copy of the page", async () => {
    const host = new URL(loginUrl).hostname;
    for (const url of [`https://${host}.evil.test/`, `http://${host}/`]) {
      const token = await pick();
      expect(await request(token, page(url))).toEqual({ ok: false, error: "forbidden" });
    }
  });

  it("refuses another tab or a different item", async () => {
    const t1 = await pick();
    expect(await request(t1, page(loginUrl, 8))).toEqual({ ok: false, error: "forbidden" });
    const t2 = await pick();
    expect(await request(t2, page(loginUrl), CARD.id)).toEqual({ ok: false, error: "forbidden" });
  });

  it("lets a token expire", async () => {
    const token = await pick();
    clock += FILL_TOKEN_LIFETIME_MS + 1;
    expect(await request(token, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
  });

  it("a one-time code for a login that has one, for the matching page", async () => {
    const token = await pick({ kind: "otp" });
    const reply = (await request(token, page(loginUrl))) as { data: { kind: string; code: string } };
    expect(reply.data.kind).toBe("otp");
    expect(reply.data.code).toMatch(/^\d{6}$/);
  });

  it("a card only on a secure page, only through the menu", async () => {
    const t1 = await pick({ itemId: CARD.id, kind: "card", pageUrl: "https://shop.test/pay" });
    expect(await request(t1, page("https://shop.test/pay"), CARD.id)).toMatchObject({ ok: true, data: { kind: "card", number: expect.stringMatching(/^\d+$/) } });
    const t2 = await pick({ itemId: CARD.id, kind: "card", pageUrl: "http://shop.test/pay" });
    expect(await request(t2, page("http://shop.test/pay"), CARD.id)).toEqual({ ok: false, error: "forbidden" });
  });

  it("will not hand out an SSH key, nor a card as a login", async () => {
    const ssh = await pick({ itemId: SSH.id });
    expect(await request(ssh, page("https://anything.test/"), SSH.id)).toEqual({ ok: false, error: "forbidden" });
    const asLogin = await pick({ itemId: CARD.id, kind: "login" });
    expect(await request(asLogin, page(loginUrl), CARD.id)).toEqual({ ok: false, error: "forbidden" });
  });

  it("does not fill once locked", async () => {
    const token = await pick();
    await stack.session.lock();
    expect(await request(token, page(loginUrl))).toMatchObject({ ok: false });
  });

  it("passes the menu's size and close to the frame that opened it", async () => {
    await ask({ type: "open_menu", kind: "login", rect }, page(loginUrl, 7, 2));
    await ask({ type: "menu_size", height: 5000 }, inlineMenu());
    expect(deliver).toHaveBeenCalledWith(7, 2, { type: "resize_menu", height: 360 });
    await ask({ type: "menu_close" }, inlineMenu());
    expect(deliver).toHaveBeenCalledWith(7, 2, { type: "hide_menu" });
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
