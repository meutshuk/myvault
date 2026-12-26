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
let deliver: Mock<(tabId: number, frameId: number, message: PushedMessage) => Promise<boolean>>;
let inject: Mock<(tabId: number) => Promise<boolean>>;
let loginUrl: string; // an address the fixture login is saved for

beforeEach(async () => {
  resetBrowser();
  clock = 1_000_000;
  deliver = vi.fn(async () => true) as typeof deliver;
  inject = vi.fn(async () => true) as typeof inject;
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
    inject,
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
      { type: "trash_list" },
      { type: "trash", id: LOGIN.id },
      { type: "restore", id: LOGIN.id },
      { type: "remove_forever", id: LOGIN.id },
      { type: "trash_empty" },
      { type: "used_by", id: LOGIN.id },
      { type: "old_password", id: LOGIN.id, changedAt: 1 },
      { type: "old_passwords_clear", id: LOGIN.id },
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
    expect(reply).toEqual({ ok: true, data: { state: "unlocked", matches: 1, bar: false } });
    const elsewhere = await ask({ type: "frame_context" }, page("https://unrelated.test/"));
    expect(elsewhere).toEqual({ ok: true, data: { state: "unlocked", matches: 0, bar: false } });
    expect(JSON.stringify(reply)).not.toContain("hunter2");
  });

  it("learns nothing but the lock state while locked", async () => {
    await stack.session.lock();
    expect(await ask({ type: "frame_context" }, page(loginUrl))).toEqual({ ok: true, data: { state: "locked", matches: 0, bar: false } });
  });

  it("ignores a url or origin put in the message: the browser's word is the one used", async () => {
    const reply = await ask({ type: "frame_context", url: loginUrl, origin: new URL(loginUrl).origin }, page("https://unrelated.test/"));
    expect(reply).toEqual({ ok: true, data: { state: "unlocked", matches: 0, bar: false } });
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

  it("offers the login just filled first when a code is asked for on the next page", async () => {
    await stack.items.create({ type: "login", name: "Aardvark", username: "z", password: "p", urls: [loginUrl], notes: "", totp: "JBSWY3DPEHPK3PXP", folder_id: null });
    const token = await pick();
    await request(token, page(loginUrl));
    await ask({ type: "open_menu", kind: "otp", rect }, page(loginUrl));
    const reply = (await ask({ type: "menu_state" }, inlineMenu())) as { data: { items: { id: string }[] } };
    expect(reply.data.items[0]?.id).toBe(LOGIN.id);
    expect(reply.data.items).toHaveLength(2);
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

  it("a login moved to the trash is no longer offered, and a click made just before fills nothing", async () => {
    await ask({ type: "open_menu", kind: "login", rect }, page(loginUrl));
    await ask({ type: "menu_pick", itemId: LOGIN.id }, inlineMenu());
    const token = (deliver.mock.calls.at(-1)![2] as { token: string }).token;
    expect(await ask({ type: "trash", id: LOGIN.id }, popup)).toEqual({ ok: true, data: null });

    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "menu_state" }, inlineMenu())).toMatchObject({ ok: true, data: { items: [] } });
    expect(await ask({ type: "menu_pick", itemId: LOGIN.id }, inlineMenu())).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "frame_context" }, page(loginUrl))).toMatchObject({ data: { matches: 0 } });
    expect(await ask({ type: "matches", url: loginUrl }, popup)).toEqual({ ok: true, data: [] });
    expect(await router.autofillBest(7, loginUrl)).toBe("none");

    await ask({ type: "restore", id: LOGIN.id }, popup);
    expect(await ask({ type: "frame_context" }, page(loginUrl))).toMatchObject({ data: { matches: 1 } });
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

describe("save and update prompts", () => {
  const bar = (tab = 7) => ({ id: RUNTIME_ID, url: `${BASE}save-bar.html`, tab: { id: tab }, frameId: 2 });
  const shop = "https://shop.example.test/login";
  const submit = (over: Record<string, unknown> = {}, sender: object = page(shop)) =>
    ask({ type: "capture_submit", username: "bob@shop.test", password: "bob-pass-1", changing: false, ...over }, sender);

  it("a new login: the bar offers to save it, and saving stores it with the page's site", async () => {
    await submit();
    expect(await ask({ type: "frame_context" }, page(shop))).toMatchObject({ ok: true, data: { bar: true } });
    expect(await ask({ type: "open_bar" }, page(shop))).toEqual({ ok: true, data: null });
    expect(await ask({ type: "bar_state" }, bar())).toEqual({ ok: true, data: { mode: "save", host: "shop.example.test", username: "bob@shop.test" } });

    expect(await ask({ type: "bar_save" }, bar())).toEqual({ ok: true, data: null });
    expect(deliver).toHaveBeenCalledWith(7, 0, { type: "hide_bar" });
    const saved = stack.items.list().find((entry) => entry.username === "bob@shop.test")!;
    expect(saved.urls).toEqual(["https://shop.example.test"]);
    const view = await stack.items.view(saved.id);
    expect(view.password).toBe("bob-pass-1");
    // The capture is gone: a second yes does nothing.
    expect(await ask({ type: "bar_save" }, bar())).toEqual({ ok: false, error: "forbidden" });
  });

  describe("after a password was generated for the sign-up form", () => {
    const join = "https://new.example.test/join";
    /** Clicks the generate icon, as the page's content script would, and returns what was kept. */
    async function generated(extra: Record<string, unknown> = {}) {
      const made = ((await ask({ type: "generate_for_field", username: "", ...extra }, page(join))) as { data: { itemId: string; token: string } }).data;
      const filled = (await ask({ type: "fill_request", itemId: made.itemId, token: made.token }, page(join))) as { data: { password: string } };
      return { itemId: made.itemId, password: filled.data.password };
    }
    const countLogins = () => stack.items.list().filter((entry) => entry.item_type === "login").length;
    const barShown = async (tab = 7, url = join) => ((await ask({ type: "frame_context" }, page(url, tab))) as { data: { bar: boolean } }).data.bar;

    it("the username typed after the password is put on that login, with no second login and no bar", async () => {
      const { itemId, password } = await generated();
      const count = countLogins();
      await submit({ username: "alex@new.test", password }, page(join));
      expect(countLogins()).toBe(count);
      expect((await stack.items.view(itemId)).username).toBe("alex@new.test");
      expect(await barShown()).toBe(false);
      expect(await ask({ type: "bar_state" }, bar())).toEqual({ ok: false, error: "forbidden" });
    });

    it("a password-only step, with no username to add, offers nothing either", async () => {
      const { password } = await generated({ username: "alex@new.test" });
      const count = countLogins();
      await submit({ username: "", password }, page(join));
      expect(countLogins()).toBe(count);
      expect(await barShown()).toBe(false);
    });

    it("the same username and password is already saved: nothing to offer", async () => {
      const { password } = await generated({ username: "alex@new.test" });
      await submit({ username: "alex@new.test", password }, page(join));
      expect(await barShown()).toBe(false);
    });

    it("a different username with that password is a different login, so it is still offered", async () => {
      const { itemId, password } = await generated({ username: "alex@new.test" });
      await submit({ username: "sam@new.test", password }, page(join));
      expect(await barShown()).toBe(true);
      expect(await ask({ type: "bar_state" }, bar())).toMatchObject({ ok: true, data: { mode: "save", username: "sam@new.test" } });
      expect((await stack.items.view(itemId)).username).toBe("alex@new.test");
    });

    it("only a login with that very password and no username is taken: another password, or another site, is not", async () => {
      const { itemId } = await generated();
      await submit({ username: "alex@new.test", password: "typed-by-hand-1" }, page(join));
      expect((await stack.items.view(itemId)).username).toBe("");
      expect(await barShown()).toBe(true);

      await ask({ type: "bar_dismiss" }, bar());
      const mine = (await stack.items.view(itemId)).password;
      await submit({ username: "alex@new.test", password: String(mine) }, page("https://elsewhere.other.test/join", 9));
      expect((await stack.items.view(itemId)).username).toBe("");
      expect(await barShown(9, "https://elsewhere.other.test/join")).toBe(true);
    });

    it("does not touch a login that already has a username", async () => {
      const entry = stack.items.list().find((e) => e.id === LOGIN.id)!;
      const password = String((await stack.items.view(LOGIN.id)).password);
      await submit({ username: "someone-new@example.test", password }, page(loginUrl));
      expect((await stack.items.view(LOGIN.id)).username).toBe(entry.username);
      expect(await barShown(7, loginUrl)).toBe(true);
    });
  });

  describe("naming the saved login", () => {
    const save = async (over: Record<string, unknown> = {}, url = shop) => {
      await submit(over, page(url));
      await ask({ type: "bar_save" }, bar());
      return stack.items.list().find((entry) => entry.username === "bob@shop.test")!;
    };

    it("is the name the page gives itself", async () => {
      const saved = await save({ hints: { site_name: "Shop", title: "Sign in to Shop" } });
      expect(saved.name).toBe("Shop");
    });

    it("is the site's own name from the title when the page gives none", async () => {
      const saved = await save({ hints: { title: "Log in - Example" } });
      expect(saved.name).toBe("Example");
    });

    it("is the plain domain, never a subdomain or a URL, when the page says nothing", async () => {
      expect((await save()).name).toBe("example.test");
    });

    it("does not trust what a page sends: wrong types and huge text fall back or are cut", async () => {
      expect((await save({ hints: { site_name: 42, title: { x: 1 } } })).name).toBe("example.test");
    });

    it("keeps the page's name out of the update offer, which names the existing login", async () => {
      const entry = stack.items.list().find((e) => e.id === LOGIN.id)!;
      await ask({ type: "capture_submit", username: entry.username, password: "rotated-pass", changing: false, hints: { site_name: "Imposter" } }, page(loginUrl));
      expect(await ask({ type: "bar_state" }, bar())).toMatchObject({ ok: true, data: { mode: "update", name: "AWS Root Console" } });
      await ask({ type: "bar_save" }, bar());
      expect((await stack.items.view(LOGIN.id)).name).toBe("AWS Root Console");
    });
  });

  describe("the site's icon", () => {
    const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const OTHER = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR42mNk+M/wn4EIwDiqEAAC9gH/Zp8aAAAAAElFTkSuQmCC";
    const saved = () => stack.items.list().find((entry) => entry.username === "bob@shop.test")!;

    it("is kept with a new login, and the bar can show it", async () => {
      await submit({ icon: PNG });
      expect(await ask({ type: "bar_state" }, bar())).toMatchObject({ ok: true, data: { mode: "save", icon: PNG } });
      await ask({ type: "bar_save" }, bar());
      expect(saved().icon).toBe(PNG);
      expect((await stack.items.view(saved().id)).icon).toBe(PNG);
    });

    it("is simply absent when the page gave none", async () => {
      await submit();
      await ask({ type: "bar_save" }, bar());
      expect(saved().icon ?? null).toBeNull();
    });

    it("is dropped when it is not a small PNG, and never stops the login from being saved", async () => {
      for (const bad of ["https://shop.example.test/favicon.ico", "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", `data:image/png;base64,iVBORw0KGgo${"A".repeat(20_000)}`, 7]) {
        await submit({ icon: bad });
        expect(await ask({ type: "bar_save" }, bar())).toEqual({ ok: true, data: null });
        expect(saved().icon ?? null).toBeNull();
        await stack.items.remove(saved().id);
      }
    });

    it("is given to an older login without one when its password is updated, and nothing else about it changes", async () => {
      const before = stack.items.list().find((e) => e.id === LOGIN.id)!;
      expect(before.icon ?? null).toBeNull();
      await ask({ type: "capture_submit", username: before.username, password: "rotated-pass", changing: false, icon: PNG }, page(loginUrl));
      await ask({ type: "bar_save" }, bar());
      const after = await stack.items.view(LOGIN.id);
      expect(after).toMatchObject({ password: "rotated-pass", icon: PNG, name: before.name, username: before.username });
    });

    it("does not replace the picture a login already has", async () => {
      await stack.items.update(LOGIN.id, { icon: PNG });
      const entry = stack.items.list().find((e) => e.id === LOGIN.id)!;
      await ask({ type: "capture_submit", username: entry.username, password: "rotated-pass", changing: false, icon: OTHER }, page(loginUrl));
      await ask({ type: "bar_save" }, bar());
      expect((await stack.items.view(LOGIN.id)).icon).toBe(PNG);
    });
  });

  it("the bar never receives the password", async () => {
    await submit();
    expect(JSON.stringify(await ask({ type: "bar_state" }, bar()))).not.toContain("bob-pass-1");
  });

  it("an existing login with a new password: offers to update, and keeps its other fields", async () => {
    const entry = stack.items.list().find((e) => e.id === LOGIN.id)!;
    await ask({ type: "capture_submit", username: entry.username, password: "rotated-pass", changing: false }, page(loginUrl));
    const state = (await ask({ type: "bar_state" }, bar())) as { data: { mode: string; name: string } };
    expect(state.data).toMatchObject({ mode: "update", name: "AWS Root Console" });
    await ask({ type: "bar_save" }, bar());
    const view = await stack.items.view(LOGIN.id);
    expect(view.password).toBe("rotated-pass");
    expect(view.totp).toBe("JBSWY3DPEHPK3PXP");
    expect(view.from_a_newer_app).toEqual({ keep: true });
  });

  it("the same password again: nothing to offer", async () => {
    const entry = stack.items.list().find((e) => e.id === LOGIN.id)!;
    await ask({ type: "capture_submit", username: entry.username, password: "hunter2-hunter2", changing: false }, page(loginUrl));
    expect(await ask({ type: "bar_state" }, bar())).toEqual({ ok: false, error: "forbidden" });
  });

  it("a change-password form with no username updates the one login for the site", async () => {
    await ask({ type: "capture_submit", username: "", password: "changed-pass", changing: true }, page(loginUrl));
    expect(await ask({ type: "bar_state" }, bar())).toMatchObject({ ok: true, data: { mode: "update" } });
  });

  it("while locked it asks to unlock, and keeps the capture", async () => {
    await submit();
    await stack.session.lock();
    expect(await ask({ type: "bar_state" }, bar())).toMatchObject({ ok: true, data: { mode: "locked" } });
    expect(await ask({ type: "bar_save" }, bar())).toMatchObject({ ok: false });
  });

  it("'never for this site' remembers the site and stops later offers", async () => {
    await submit();
    await ask({ type: "bar_never" }, bar());
    expect(((await ask({ type: "get_settings" }, popup)) as { data: { neverSave: string[] } }).data.neverSave).toEqual(["example.test"]);
    await submit({}, page("https://other.example.test/login"));
    expect(await ask({ type: "open_bar" }, page("https://other.example.test/"))).toEqual({ ok: false, error: "forbidden" });
  });

  it("does nothing when the person turned the offer off", async () => {
    await ask({ type: "set_settings", settings: { offerToSave: false } }, popup);
    expect(await submit()).toEqual({ ok: true, data: { kept: false } });
  });

  it("only offers on the site that was submitted, in the top frame, and expires", async () => {
    await submit();
    expect(await ask({ type: "open_bar" }, page("https://unrelated.test/"))).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "open_bar" }, page(shop, 7, 3))).toEqual({ ok: false, error: "forbidden" });
    clock += 3 * 60_000;
    expect(await ask({ type: "open_bar" }, page(shop))).toEqual({ ok: false, error: "forbidden" });
  });

  it("takes the origin from the browser, not from the message", async () => {
    await submit({ origin: "https://spoofed.test" });
    expect(((await ask({ type: "bar_state" }, bar())) as { data: { host: string } }).data.host).toBe("shop.example.test");
  });

  it("the bar buttons work only from our save bar frame, not from a page, the popup or the menu", async () => {
    await submit();
    for (const sender of [page(shop), popup, inlineMenu(), { ...bar(), frameId: 0 }]) {
      expect(await ask({ type: "bar_save" }, sender)).toEqual({ ok: false, error: "forbidden" });
      expect(await ask({ type: "bar_never" }, sender)).toEqual({ ok: false, error: "forbidden" });
    }
    expect(stack.items.list().some((e) => e.username === "bob@shop.test")).toBe(false);
  });

  it("a page can submit captures but nothing else about prompts", async () => {
    expect(await ask({ type: "bar_state" }, page(shop))).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("generating a password for a sign-up form", () => {
  const signup = "https://new.example.test/join";
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  type Generated = { token: string; itemId: string; saved: "created" | "updated" | "failed"; name: string };
  const generate = (extra: Record<string, unknown> = {}, sender: object = page(signup)) =>
    ask({ type: "generate_for_field", username: "", ...extra }, sender) as Promise<{ ok: true; data: Generated } | { ok: false; error: string }>;
  const redeem = async (made: Generated, sender: object = page(signup)) => (await ask({ type: "fill_request", itemId: made.itemId, token: made.token }, sender)) as { ok: boolean; data?: { kind: string; password: string }; error?: string };
  const made = async (extra: Record<string, unknown> = {}, sender?: object) => {
    const reply = await generate(extra, sender);
    if (!reply.ok) throw new Error(`generate failed: ${reply.error}`);
    return reply.data;
  };

  it("saves a new login for the site at once and hands the password over once, with a token", async () => {
    const before = stack.items.list().length;
    const reply = await made({ username: "alex@new.test", hints: { site_name: "Newco" }, icon: PNG });
    expect(reply).toMatchObject({ saved: "created", name: "Newco" });
    expect(stack.items.list()).toHaveLength(before + 1);
    const view = await stack.items.view(reply.itemId);
    expect(view).toMatchObject({ type: "login", name: "Newco", username: "alex@new.test", urls: ["https://new.example.test"], icon: PNG });

    const filled = await redeem(reply);
    expect(filled).toEqual({ ok: true, data: { kind: "generated", password: view.password } });
    expect(await redeem(reply)).toEqual({ ok: false, error: "forbidden" });
  });

  it("never puts the password in the reply to the page's own request", async () => {
    const reply = await generate();
    const view = await stack.items.view((reply as { data: Generated }).data.itemId);
    expect(JSON.stringify(reply)).not.toContain(String(view.password));
  });

  it("makes a strong password: 20 characters with every kind of character", async () => {
    const reply = await made();
    const { password } = (await redeem(reply)).data!;
    expect(password).toHaveLength(20);
    expect(password).toMatch(/[A-Z]/);
    expect(password).toMatch(/[a-z]/);
    expect(password).toMatch(/[0-9]/);
    expect(password).toMatch(/[^A-Za-z0-9]/);
    expect((await made()).itemId).not.toBe("");
  });

  it("a second click on the same site replaces that login's password instead of adding another", async () => {
    const first = await made({ hints: { site_name: "Newco" } });
    const count = stack.items.list().length;
    const firstPassword = (await redeem(first)).data!.password;
    const second = await made();
    expect(second).toMatchObject({ saved: "updated", itemId: first.itemId, name: "Newco" });
    expect(stack.items.list()).toHaveLength(count);
    const secondPassword = (await redeem(second)).data!.password;
    expect(secondPassword).not.toBe(firstPassword);
    expect((await stack.items.view(first.itemId)).password).toBe(secondPassword);
  });

  it("fills in the username on that login if it had none and the person has typed one since", async () => {
    const first = await made();
    expect(stack.items.list().find((e) => e.id === first.itemId)!.username ?? "").toBe("");
    await made({ username: "alex@new.test" });
    expect((await stack.items.view(first.itemId)).username).toBe("alex@new.test");
    await made({ username: "someone-else@new.test" });
    expect((await stack.items.view(first.itemId)).username).toBe("alex@new.test");
  });

  it("another site, another tab, or half an hour later each get their own login", async () => {
    const first = await made();
    expect((await made({}, page("https://other.example.test/join"))).itemId).not.toBe(first.itemId);
    expect((await made({}, page(signup, 8))).itemId).not.toBe(first.itemId);
    clock += 31 * 60_000;
    const later = await made();
    expect(later.itemId).not.toBe(first.itemId);
    expect(later.saved).toBe("created");
  });

  it("is refused while locked or signed out, and saves nothing", async () => {
    const before = stack.items.list().length;
    await stack.session.lock();
    expect(await generate()).toEqual({ ok: false, error: "locked" });
    await stack.session.unlock(ACCOUNT.password);
    await stack.items.loadIndex();
    expect(stack.items.list()).toHaveLength(before);
    await stack.session.signOut();
    expect(await generate()).toEqual({ ok: false, error: "locked" });
  });

  it("the token belongs to the frame and tab that asked, and expires", async () => {
    const reply = await made();
    expect(await redeem(reply, page(signup, 99))).toEqual({ ok: false, error: "forbidden" });
    const again = await made();
    expect(await redeem(again, page(signup, 7, 4))).toEqual({ ok: false, error: "forbidden" });
    const slow = await made();
    clock += FILL_TOKEN_LIFETIME_MS + 1;
    expect(await redeem(slow)).toEqual({ ok: false, error: "forbidden" });
  });

  it("a token for a generated password cannot be used to read a saved login, nor the other way round", async () => {
    const reply = await made();
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: reply.token }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
    const token = await (async () => {
      await ask({ type: "open_menu", kind: "login", rect }, page(loginUrl));
      await ask({ type: "menu_pick", itemId: LOGIN.id }, inlineMenu(7));
      return (deliver.mock.calls.at(-1)![2] as { token: string }).token;
    })();
    expect(await ask({ type: "fill_request", itemId: reply.itemId, token }, page(signup))).toEqual({ ok: false, error: "forbidden" });
  });

  it("only a page's content script can ask, and bad input is refused or cut down", async () => {
    expect(await ask({ type: "generate_for_field", username: "" }, popup)).toEqual({ ok: false, error: "bad_message" });
    expect(await ask({ type: "generate_for_field", username: "" }, other)).toEqual({ ok: false, error: "forbidden" });
    expect(await ask({ type: "generate_for_field", username: 5 }, page(signup))).toEqual({ ok: false, error: "bad_message" });
    const long = await made({ username: "u".repeat(5000), hints: { site_name: 42 }, icon: "https://x.test/i.ico" });
    const view = await stack.items.view(long.itemId);
    expect(String(view.username)).toHaveLength(512);
    expect(view.name).toBe("example.test");
    expect(view.icon ?? null).toBeNull();
  });

  it("still fills the page if the vault could not store it, and says so", async () => {
    vi.spyOn(stack.items, "create").mockRejectedValueOnce(new Error("disk full"));
    const reply = await made();
    expect(reply).toMatchObject({ saved: "failed", itemId: "" });
    expect((await redeem(reply)).data?.password).toHaveLength(20);
  });
});

describe("autofill from the popup, the shortcut and the right-click menu", () => {
  it("the popup fills the open tab's top frame", async () => {
    expect(await ask({ type: "autofill_tab", itemId: LOGIN.id, tabId: 7 }, popup)).toEqual({ ok: true, data: null });
    expect(deliver).toHaveBeenCalledWith(7, 0, expect.objectContaining({ type: "fill", itemId: LOGIN.id, intent: "login" }));
    const token = (deliver.mock.calls[0]![2] as { token: string }).token;
    expect(await ask({ type: "fill_request", itemId: LOGIN.id, token }, page(loginUrl))).toMatchObject({ ok: true, data: { kind: "login" } });
  });

  it("a page cannot ask for it", async () => {
    expect(await ask({ type: "autofill_tab", itemId: LOGIN.id, tabId: 7 }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
    expect(deliver).not.toHaveBeenCalled();
  });

  describe("when the page has no content script (site access not allowed, or a tab opened before install)", () => {
    it("injects our script and delivers again, so the click still works", async () => {
      deliver.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      expect(await ask({ type: "autofill_tab", itemId: LOGIN.id, tabId: 7 }, popup)).toEqual({ ok: true, data: null });
      expect(inject).toHaveBeenCalledWith(7);
      expect(deliver).toHaveBeenCalledTimes(2);
      // Both deliveries carry the same one-use token, and it still works once.
      const [first, second] = deliver.mock.calls.map((call) => (call[2] as { token: string }).token);
      expect(first).toBe(second);
      expect(await ask({ type: "fill_request", itemId: LOGIN.id, token: first! }, page(loginUrl))).toMatchObject({ ok: true });
    });

    it("says so, and leaves no token behind, when it cannot get in either", async () => {
      deliver.mockResolvedValue(false);
      inject.mockResolvedValue(false);
      expect(await ask({ type: "autofill_tab", itemId: LOGIN.id, tabId: 7 }, popup)).toEqual({ ok: false, error: "no_content_script" });
      const token = (deliver.mock.calls[0]![2] as { token: string }).token;
      expect(await ask({ type: "fill_request", itemId: LOGIN.id, token }, page(loginUrl))).toEqual({ ok: false, error: "forbidden" });
    });

    it("says so when it got in but the page still did not answer", async () => {
      deliver.mockResolvedValue(false);
      expect(await ask({ type: "autofill_tab", itemId: LOGIN.id, tabId: 7 }, popup)).toEqual({ ok: false, error: "no_content_script" });
      expect(deliver).toHaveBeenCalledTimes(2);
    });

    it("does not inject when the page was reached the first time", async () => {
      await ask({ type: "autofill_tab", itemId: LOGIN.id, tabId: 7 }, popup);
      expect(inject).not.toHaveBeenCalled();
    });
  });

  it("the shortcut fills when exactly one login fits, otherwise asks the person", async () => {
    expect(await router.autofillBest(7, loginUrl)).toBe("filled");
    expect(await router.autofillBest(7, "https://nothing.test/")).toBe("none");
    await stack.items.create({ type: "login", name: "Second", username: "x", password: "y", urls: [loginUrl], notes: "", totp: "", folder_id: null });
    expect(await router.autofillBest(7, loginUrl)).toBe("choose");
    await stack.session.lock();
    expect(await router.autofillBest(7, loginUrl)).toBe("locked");
  });

  it("the shortcut says when the page cannot be reached, so the person is shown why", async () => {
    deliver.mockResolvedValue(false);
    inject.mockResolvedValue(false);
    expect(await router.autofillBest(7, loginUrl)).toBe("unreachable");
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
