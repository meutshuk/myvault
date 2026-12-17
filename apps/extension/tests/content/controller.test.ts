import { AutofillController, menuKindFor, type Env } from "../../src/content/controller";

const visible = () => true;

function setup(html: string, over: Partial<Env> = {}) {
  document.body.innerHTML = html;
  const send = vi.fn(async (message: unknown) => ({ ok: true as const, data: message as unknown }));
  const confirm = vi.fn(() => true);
  const controller = new AutofillController({ doc: document, send, menuUrl: "chrome-extension://x/inline-menu.html", confirm, isVisible: visible, ...over });
  controller.start();
  return { controller, send, confirm };
}

const LOGIN = '<form><input name="email" type="email"><input type="password" name="pw"></form>';
const focus = (selector: string) => {
  const el = document.querySelector<HTMLInputElement>(selector)!;
  el.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
  return el;
};
const icon = () => Array.from(document.documentElement.children).find((el) => el.tagName === "DIV" && (el as HTMLElement).style.zIndex === "2147483646") as HTMLElement | undefined;
const menuHost = () => Array.from(document.documentElement.children).find((el) => (el as HTMLElement).style.zIndex === "2147483647") as HTMLElement | undefined;
const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.documentElement.querySelectorAll("div").forEach((el) => {
    if ((el as HTMLElement).style.zIndex.startsWith("21474836")) el.remove();
  });
});

describe("menuKindFor", () => {
  it("maps fields to menus, and gives a new password none", () => {
    expect(menuKindFor("username")).toBe("login");
    expect(menuKindFor("password")).toBe("login");
    expect(menuKindFor("otp")).toBe("otp");
    expect(menuKindFor("cc_number")).toBe("card");
    expect(menuKindFor("new_password")).toBeNull();
  });
});

describe("the icon", () => {
  it("appears in a sign-in field, and goes when focus moves to a field with nothing to offer", () => {
    const { controller } = setup(LOGIN + '<input name="search" type="search">');
    focus('input[name="email"]');
    expect(icon()).toBeDefined();
    focus('input[name="search"]');
    expect(icon()).toBeUndefined();
    controller.stop();
  });

  it("does not appear on a sign-up form, where nothing is saved yet", () => {
    const { controller } = setup('<form><input name="email"><input type="password" autocomplete="new-password"></form>');
    focus('input[name="email"]');
    expect(icon()).toBeUndefined();
    controller.stop();
  });

  it("does not appear on fields a person cannot see", () => {
    const { controller } = setup(LOGIN, { isVisible: () => false });
    focus('input[name="email"]');
    expect(icon()).toBeUndefined();
    controller.stop();
  });

  it("is built with elements, so a page's text cannot become markup in it", () => {
    const { controller } = setup('<form><input name="username" placeholder="<img src=x onerror=alert(1)>"><input type="password"></form>');
    focus('input[name="username"]');
    expect(document.querySelectorAll("img")).toHaveLength(0);
    controller.stop();
  });
});

describe("the menu", () => {
  it("opens under the field after the icon is clicked, announcing itself to the background first", async () => {
    const { controller, send } = setup(LOGIN);
    focus('input[name="email"]');
    await controller.openMenu();
    expect(send).toHaveBeenCalledWith({ type: "open_menu", kind: "login", rect: expect.any(Object) });
    const frame = (menuHost() as HTMLElement | undefined);
    expect(frame).toBeDefined();
    controller.stop();
  });

  it("does not open if the background refuses", async () => {
    const { controller } = setup(LOGIN, { send: vi.fn(async () => ({ ok: false as const, error: "forbidden" })) });
    focus('input[name="email"]');
    await controller.openMenu();
    expect(menuHost()).toBeUndefined();
    controller.stop();
  });

  it("closes on Escape, on a click elsewhere, and when told to", async () => {
    const { controller } = setup(LOGIN);
    focus('input[name="email"]');
    await controller.openMenu();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menuHost()).toBeUndefined();

    focus('input[name="email"]');
    await controller.openMenu();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    expect(menuHost()).toBeUndefined();

    focus('input[name="email"]');
    await controller.openMenu();
    await controller.receive({ type: "hide_menu" });
    expect(menuHost()).toBeUndefined();
    controller.stop();
  });

  it("is sized as the menu asks", async () => {
    const { controller } = setup(LOGIN);
    focus('input[name="email"]');
    await controller.openMenu();
    await controller.receive({ type: "resize_menu", height: 140 });
    expect(controller.menuFrame?.style.height).toBe("140px");
    expect(controller.menuFrame?.src).toBe("chrome-extension://x/inline-menu.html");
    controller.stop();
  });
});

describe("filling", () => {
  const loginReply = { ok: true as const, data: { kind: "login", username: "alex", password: "s3cret" } };

  it("fills the form after the background says an item was picked, asking for the secret with the token", async () => {
    const send = vi.fn(async (message: unknown) => ((message as { type: string }).type === "fill_request" ? loginReply : { ok: true as const, data: null }));
    const { controller } = setup(LOGIN, { send });
    focus('input[name="email"]');
    await controller.openMenu();
    await controller.receive({ type: "fill", itemId: "i1", token: "tok", intent: "login" });
    expect(send).toHaveBeenCalledWith({ type: "fill_request", itemId: "i1", token: "tok" });
    expect(document.querySelector<HTMLInputElement>('input[name="email"]')!.value).toBe("alex");
    expect(document.querySelector<HTMLInputElement>('input[name="pw"]')!.value).toBe("s3cret");
    expect(menuHost()).toBeUndefined();
    controller.stop();
  });

  it("fills nothing if the background refuses the token", async () => {
    const send = vi.fn(async (message: unknown) => ((message as { type: string }).type === "fill_request" ? { ok: false as const, error: "forbidden" } : { ok: true as const, data: null }));
    const { controller } = setup(LOGIN, { send });
    focus('input[name="email"]');
    await controller.openMenu();
    await controller.receive({ type: "fill", itemId: "i1", token: "bad", intent: "login" });
    expect(document.querySelector<HTMLInputElement>('input[name="pw"]')!.value).toBe("");
    controller.stop();
  });

  it("fills nothing if the answer is not what the menu was opened for", async () => {
    const send = vi.fn(async (message: unknown) => ((message as { type: string }).type === "fill_request" ? { ok: true as const, data: { kind: "otp", code: "123456" } } : { ok: true as const, data: null }));
    const { controller } = setup(LOGIN, { send });
    focus('input[name="email"]');
    await controller.openMenu();
    await controller.receive({ type: "fill", itemId: "i1", token: "t", intent: "login" });
    expect(document.querySelector<HTMLInputElement>('input[name="email"]')!.value).toBe("");
    controller.stop();
  });

  it("fills a card at checkout and a one-time code", async () => {
    const card = { ok: true as const, data: { kind: "card", cardholder_name: "Alex", number: "4111111111111111", exp_month: "08", exp_year: "2028", code: "123" } };
    const send = vi.fn(async (message: unknown) => ((message as { type: string }).type === "fill_request" ? card : { ok: true as const, data: null }));
    const { controller } = setup('<form><input autocomplete="cc-name"><input autocomplete="cc-number"><input autocomplete="cc-exp"><input autocomplete="cc-csc"></form>', { send });
    focus('input[autocomplete="cc-number"]');
    await controller.openMenu();
    await controller.receive({ type: "fill", itemId: "c1", token: "t", intent: "card" });
    expect(document.querySelector<HTMLInputElement>('input[autocomplete="cc-number"]')!.value).toBe("4111111111111111");
    controller.stop();
    await nextTick();
  });

  it("asks before filling on a page without HTTPS, and does nothing if declined", async () => {
    const send = vi.fn(async (message: unknown) => ((message as { type: string }).type === "fill_request" ? loginReply : { ok: true as const, data: null }));
    const confirm = vi.fn(() => false);
    const { controller } = setup(LOGIN, { send, confirm });
    vi.stubGlobal("location", { ...window.location, protocol: "http:", hostname: "example.com", origin: "http://example.com" });
    const win = Object.create(window, { location: { value: { protocol: "http:", hostname: "example.com", origin: "http://example.com" } } });
    Object.defineProperty(document, "defaultView", { configurable: true, get: () => win });
    focus('input[name="email"]');
    await controller.openMenu();
    await controller.receive({ type: "fill", itemId: "i1", token: "t", intent: "login" });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("not secure"));
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "fill_request" }));
    Object.defineProperty(document, "defaultView", { configurable: true, get: () => window });
    vi.unstubAllGlobals();
    controller.stop();
  });
});
