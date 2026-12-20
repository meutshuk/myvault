import { AutofillController, menuKindFor, type Env } from "../../src/content/controller";

const visible = () => true;

function setup(html: string, over: Partial<Env> = {}) {
  document.body.innerHTML = html;
  const send = vi.fn(async (message: unknown) => ({ ok: true as const, data: message as unknown }));
  const confirm = vi.fn(() => true);
  const controller = new AutofillController({ doc: document, send, menuUrl: "chrome-extension://x/inline-menu.html", barUrl: "chrome-extension://x/save-bar.html", confirm, isVisible: visible, ...over });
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

  describe("for a field that already has focus", () => {
    /** The page focused the field (as Google and GitHub do) before this script started, so no focus event will come. */
    function startedAfterFocus(html: string, over: Partial<Env> = {}) {
      document.body.innerHTML = html;
      document.querySelector<HTMLInputElement>('input[name="email"]')!.focus();
      const send = vi.fn(async (message: unknown) => ({ ok: true as const, data: message as unknown }));
      const controller = new AutofillController({ doc: document, send, menuUrl: "x", barUrl: "y", confirm: () => true, isVisible: visible, readIcon: async () => null, ...over });
      controller.start();
      return controller;
    }

    it("appears as soon as the script starts", () => {
      const controller = startedAfterFocus(LOGIN);
      expect(icon()).toBeDefined();
      controller.stop();
    });

    it("does not appear when the focused field has nothing to offer", () => {
      document.body.innerHTML = '<input name="search" type="search">';
      document.querySelector<HTMLInputElement>('input[name="search"]')!.focus();
      const controller = new AutofillController({ doc: document, send: vi.fn(async () => undefined), menuUrl: "x", barUrl: "y", confirm: () => true, isVisible: visible, readIcon: async () => null });
      controller.start();
      expect(icon()).toBeUndefined();
      controller.stop();
    });

    it("appears when a field is clicked even though no focus event came, as when it was already focused", () => {
      const { controller } = setup(LOGIN);
      expect(icon()).toBeUndefined();
      document.querySelector('input[name="email"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
      expect(icon()).toBeDefined();
      controller.stop();
    });
  });

  it("is built with elements, so a page's text cannot become markup in it", () => {
    const { controller } = setup('<form><input name="username" placeholder="<img src=x onerror=alert(1)>"><input type="password"></form>');
    focus('input[name="username"]');
    expect(document.querySelectorAll("img")).toHaveLength(0);
    controller.stop();
  });
});

describe("the generate icon", () => {
  const SIGNUP = '<form><input name="email" type="email"><input type="password" autocomplete="new-password" name="pw"><input type="password" autocomplete="new-password" name="pw2"></form>';
  const PASSWORD = "Gen#rated-Pass-12345";
  const value = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!.value;

  /** A background that knows the generate flow: ask, then redeem the token. */
  function background(over: { generate?: unknown; fill?: unknown } = {}) {
    return vi.fn(async (message: unknown) => {
      const { type } = message as { type: string };
      if (type === "generate_for_field") return over.generate ?? { ok: true, data: { token: "tok-1", itemId: "item-1", saved: "created", name: "Acme" } };
      if (type === "fill_request") return over.fill ?? { ok: true, data: { kind: "generated", password: PASSWORD } };
      return { ok: true, data: null };
    });
  }
  const run = (html = SIGNUP, over: { generate?: unknown; fill?: unknown; copy?: Env["copy"] } = {}) => {
    const send = background(over);
    const copy = vi.fn(over.copy ?? (async () => true));
    const made = setup(html, { send: send as never, copy });
    // What the generate flow said, leaving out the controller's own start-up messages.
    const flow = () => send.mock.calls.map((c) => c[0] as { type: string }).filter((m) => m.type === "generate_for_field" || m.type === "fill_request");
    return { ...made, send, copy, flow };
  };

  it("shows in a new-password box, where a sign-in form shows the key", () => {
    const { controller } = run();
    focus('input[name="pw"]');
    expect(controller.iconKind).toBe("generate");
    focus('input[name="pw2"]');
    expect(controller.iconKind).toBe("generate");
    focus('input[name="email"]');
    expect(controller.iconKind).toBeNull();
    controller.stop();
    const login = setup(LOGIN);
    focus('input[name="pw"]');
    expect(login.controller.iconKind).toBe("login");
    login.controller.stop();
  });

  it("shows on a sign-up whose first box never says it is new, and key on a change-password form's current box", () => {
    const confirm = run('<form><input name="email"><input type="password" name="password"><input type="password" name="password_confirm"></form>');
    focus('input[name="password"]');
    expect(confirm.controller.iconKind).toBe("generate");
    confirm.controller.stop();
    const change = run('<form><input type="password" name="current"><input type="password" autocomplete="new-password" name="next"></form>');
    focus('input[name="current"]');
    expect(change.controller.iconKind).toBe("login");
    focus('input[name="next"]');
    expect(change.controller.iconKind).toBe("generate");
    change.controller.stop();
  });

  it("asks the background for a password, fills every new-password box, copies it and says so", async () => {
    const { controller, flow, copy } = run();
    document.querySelector<HTMLInputElement>('input[name="email"]')!.value = "alex@acme.dev";
    focus('input[name="pw"]');
    await controller.generateHere();

    expect(flow().map((m) => m.type)).toEqual(["generate_for_field", "fill_request"]);
    expect(flow()[0]).toMatchObject({ type: "generate_for_field", username: "alex@acme.dev" });
    expect(flow()[1]).toEqual({ type: "fill_request", itemId: "item-1", token: "tok-1" });
    expect(value("pw")).toBe(PASSWORD);
    expect(value("pw2")).toBe(PASSWORD);
    expect(value("email")).toBe("alex@acme.dev");
    expect(copy).toHaveBeenCalledWith(PASSWORD);
    expect(controller.toastText).toMatch(/filled/i);
    expect(controller.toastText).toMatch(/copied/i);
    expect(controller.toastText).toMatch(/saved/i);
    controller.stop();
  });

  it("never sends the password anywhere but into the page's boxes and the clipboard", async () => {
    const { controller, send } = run();
    focus('input[name="pw"]');
    await controller.generateHere();
    expect(JSON.stringify(send.mock.calls)).not.toContain(PASSWORD);
    controller.stop();
  });

  it("tells the person when a second click replaced the saved password", async () => {
    const { controller } = run(SIGNUP, { generate: { ok: true, data: { token: "t2", itemId: "item-1", saved: "updated", name: "Acme" } } });
    focus('input[name="pw"]');
    await controller.generateHere();
    expect(controller.toastText).toMatch(/replaced|updated/i);
    controller.stop();
  });

  it("when the vault could not keep it, still fills and copies, and warns", async () => {
    const { controller, copy } = run(SIGNUP, { generate: { ok: true, data: { token: "t3", itemId: "", saved: "failed", name: "Acme" } } });
    focus('input[name="pw"]');
    await controller.generateHere();
    expect(value("pw")).toBe(PASSWORD);
    expect(copy).toHaveBeenCalled();
    expect(controller.toastText).toMatch(/not saved|couldn't save|could not save/i);
    controller.stop();
  });

  it("when the clipboard refuses, still fills and says it was not copied", async () => {
    const { controller } = run(SIGNUP, { copy: async () => false });
    focus('input[name="pw"]');
    await controller.generateHere();
    expect(value("pw")).toBe(PASSWORD);
    expect(controller.toastText).toMatch(/not copied|couldn't copy|could not copy/i);
    controller.stop();
  });

  it("while the vault is locked, fills nothing, copies nothing and says to unlock", async () => {
    const { controller, copy } = run(SIGNUP, { generate: { ok: false, error: "locked" } });
    focus('input[name="pw"]');
    await controller.generateHere();
    expect(value("pw")).toBe("");
    expect(copy).not.toHaveBeenCalled();
    expect(controller.toastText).toMatch(/unlock/i);
    controller.stop();
  });

  it("fills nothing if the token is refused", async () => {
    const { controller, copy } = run(SIGNUP, { fill: { ok: false, error: "forbidden" } });
    focus('input[name="pw"]');
    await controller.generateHere();
    expect(value("pw")).toBe("");
    expect(copy).not.toHaveBeenCalled();
    controller.stop();
  });

  it("leaves a change-password form's current password alone", async () => {
    const { controller } = run('<form><input type="password" name="current"><input type="password" autocomplete="new-password" name="next"><input type="password" name="confirm_new"></form>');
    focus('input[name="next"]');
    await controller.generateHere();
    expect(value("current")).toBe("");
    expect(value("next")).toBe(PASSWORD);
    expect(value("confirm_new")).toBe(PASSWORD);
    controller.stop();
  });

  it("does nothing when no generate icon is showing", async () => {
    const { controller, flow } = run(LOGIN);
    focus('input[name="pw"]');
    expect(controller.iconKind).toBe("login");
    await controller.generateHere();
    expect(flow()).toEqual([]);
    controller.stop();
  });

  it("makes no password when a script, not a person, clicks the icon", async () => {
    const roots: ShadowRoot[] = [];
    const attach = Element.prototype.attachShadow;
    const spy = vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init: ShadowRootInit) {
      const root = attach.call(this, init);
      roots.push(root);
      return root;
    });
    try {
      const { controller, flow } = run();
      focus('input[name="pw"]');
      const button = roots.map((root) => root.querySelector("button")).find((b) => b?.getAttribute("aria-label") === "Generate a strong password");
      expect(button).toBeTruthy();
      button!.click(); // dispatched by script: isTrusted is false
      await nextTick();
      expect(flow()).toEqual([]);
      expect(value("pw")).toBe("");
      controller.stop();
    } finally {
      spy.mockRestore();
    }
  });

  it("takes its note away when the controller stops", async () => {
    const { controller } = run();
    focus('input[name="pw"]');
    await controller.generateHere();
    expect(controller.toastText).not.toBeNull();
    controller.stop();
    expect(controller.toastText).toBeNull();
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

  describe("when nothing was clicked (the popup button, the shortcut, the right-click menu)", () => {
    const asked = (send: ReturnType<typeof vi.fn>) => send.mock.calls.filter(([m]) => (m as { type: string }).type === "fill_request");

    it("fills the sign-in form even though no field has focus and no menu is open", async () => {
      const send = vi.fn(async (message: unknown) => ((message as { type: string }).type === "fill_request" ? loginReply : { ok: true as const, data: null }));
      const { controller } = setup(LOGIN, { send });
      await controller.receive({ type: "fill", itemId: "i1", token: "tok", intent: "login" });
      expect(send).toHaveBeenCalledWith({ type: "fill_request", itemId: "i1", token: "tok" });
      expect(document.querySelector<HTMLInputElement>('input[name="email"]')!.value).toBe("alex");
      expect(document.querySelector<HTMLInputElement>('input[name="pw"]')!.value).toBe("s3cret");
      controller.stop();
    });

    it("prefers the form with a password over a search box and a sign-up form", async () => {
      const send = vi.fn(async (message: unknown) => ((message as { type: string }).type === "fill_request" ? loginReply : { ok: true as const, data: null }));
      const html = '<form><input name="q" type="search"></form><form><input name="new" autocomplete="new-password" type="password"></form>' + LOGIN;
      const { controller } = setup(html, { send });
      await controller.receive({ type: "fill", itemId: "i1", token: "tok", intent: "login" });
      expect(document.querySelector<HTMLInputElement>('input[name="pw"]')!.value).toBe("s3cret");
      expect(document.querySelector<HTMLInputElement>('input[name="new"]')!.value).toBe("");
      controller.stop();
    });

    it("fills a one-time code box", async () => {
      const send = vi.fn(async (message: unknown) => ((message as { type: string }).type === "fill_request" ? { ok: true as const, data: { kind: "otp", code: "123456" } } : { ok: true as const, data: null }));
      const { controller } = setup('<form><input name="code" autocomplete="one-time-code"></form>', { send });
      await controller.receive({ type: "fill", itemId: "i1", token: "t", intent: "otp" });
      expect(document.querySelector<HTMLInputElement>('input[name="code"]')!.value).toBe("123456");
      controller.stop();
    });

    it("asks for nothing when the page has no form that fits what was picked", async () => {
      const send = vi.fn(async () => ({ ok: true as const, data: null }));
      const { controller } = setup('<form><input name="q" type="search"></form>', { send });
      await controller.receive({ type: "fill", itemId: "i1", token: "tok", intent: "login" });
      expect(asked(send)).toHaveLength(0);
      controller.stop();
    });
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


describe("save prompt capture", () => {
  const typed = () => {
    document.querySelector<HTMLInputElement>('input[name="email"]')!.value = "alex@acme.dev";
    document.querySelector<HTMLInputElement>('input[name="pw"]')!.value = "n3w-pass";
  };
  const captured = (send: ReturnType<typeof vi.fn>) => send.mock.calls.map((c) => c[0] as { type: string }).filter((m) => m.type === "capture_submit");

  it("sends what was typed when the form is submitted", async () => {
    const { controller, send } = setup(LOGIN);
    typed();
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await nextTick();
    expect(captured(send)).toEqual([{ type: "capture_submit", username: "alex@acme.dev", password: "n3w-pass", changing: false, hints: {} }]);
    controller.stop();
  });

  it("sends what the page calls itself along with it, so the saved login can be named after the site", async () => {
    document.head.insertAdjacentHTML("beforeend", '<meta property="og:site_name" content="Acme">');
    document.title = "Sign in to Acme";
    const { controller, send } = setup(LOGIN);
    typed();
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await nextTick();
    expect(captured(send)).toEqual([
      { type: "capture_submit", username: "alex@acme.dev", password: "n3w-pass", changing: false, hints: { site_name: "Acme", title: "Sign in to Acme" } },
    ]);
    document.head.querySelector('meta[property="og:site_name"]')!.remove();
    document.title = "";
    controller.stop();
  });

  describe("sign-ins that are not a form's submit button", () => {
    // Google, Microsoft and many apps draw their own "Next" and have no <form> or a type="button" button.
    const STEP = (button: string) => `<div><input name="email" type="email"><input type="password" name="pw">${button}</div>`;
    const click = (selector: string) => {
      document.querySelector(selector)!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    };
    const clickAndCount = async (button: string) => {
      const { controller, send } = setup(STEP(button));
      typed();
      click("[data-go]");
      await nextTick();
      const count = captured(send).length;
      controller.stop();
      return count;
    };

    it("counts a button of type button whose label says it signs in", async () => {
      for (const label of ["Next", "Sign in", "Log in", "Login", "Continue", "Sign In", "Submit", "Verify", "Unlock"]) {
        expect(await clickAndCount(`<button type="button" data-go>${label}</button>`), label).toBe(1);
      }
    });

    it("counts an element that only plays a button, and one named by its aria-label or value", async () => {
      expect(await clickAndCount('<div role="button" data-go>Next</div>')).toBe(1);
      expect(await clickAndCount('<button type="button" aria-label="Sign in" data-go><svg></svg></button>')).toBe(1);
      expect(await clickAndCount('<input type="button" value="Log In" data-go>')).toBe(1);
    });

    it("counts a click on something inside the button, such as its label", async () => {
      expect(await clickAndCount('<button type="button"><span data-go>Next</span></button>')).toBe(1);
    });

    it("does not count buttons that are not signing in", async () => {
      for (const label of ["Show password", "Hide", "Forgot password?", "Create account", "Sign up", "Cancel", "Back", "Continue with Google", "Use a passkey"]) {
        expect(await clickAndCount(`<button type="button" data-go>${label}</button>`), label).toBe(0);
      }
      expect(await clickAndCount('<button type="button" data-go aria-label="Toggle password visibility"></button>')).toBe(0);
      expect(await clickAndCount('<button type="button" data-go></button>')).toBe(0);
    });

    it("still counts a plain submit or untyped button, whatever it says", async () => {
      expect(await clickAndCount('<button type="submit" data-go>Go on then</button>')).toBe(1);
      expect(await clickAndCount("<button data-go>Whatever</button>")).toBe(1);
    });

    it("counts a Next drawn outside the form that holds the fields", async () => {
      const { controller, send } = setup('<form><input name="email" type="email"><input type="password" name="pw"></form><button type="button" data-go>Next</button>');
      typed();
      click("[data-go]");
      await nextTick();
      expect(captured(send)).toHaveLength(1);
      controller.stop();
    });

    it("sends nothing until a password has been typed", async () => {
      const { controller, send } = setup(STEP('<button type="button" data-go>Next</button>'));
      click("[data-go]");
      await nextTick();
      expect(captured(send)).toHaveLength(0);
      controller.stop();
    });
  });

  describe("a sign-in in two steps on one page", () => {
    const STEP1 = '<div><input name="email" type="email"><button type="button" data-go>Next</button></div>';
    const STEP2 = '<div><input type="password" name="pw"><button type="button" data-go>Next</button></div>';
    const click = () => document.querySelector("[data-go]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));

    it("uses the username from the first step when the second step has only a password", async () => {
      const { controller, send } = setup(STEP1);
      const email = document.querySelector<HTMLInputElement>('input[name="email"]')!;
      email.value = "alex@acme.dev";
      email.dispatchEvent(new Event("input", { bubbles: true }));
      click();
      await nextTick();
      expect(captured(send)).toHaveLength(0); // no password yet

      document.body.innerHTML = STEP2;
      document.querySelector<HTMLInputElement>('input[name="pw"]')!.value = "n3w-pass";
      click();
      await nextTick();
      expect(captured(send)).toEqual([expect.objectContaining({ username: "alex@acme.dev", password: "n3w-pass" })]);
      controller.stop();
    });

    it("prefers a username shown on the password step itself", async () => {
      const { controller, send } = setup(STEP1);
      const email = document.querySelector<HTMLInputElement>('input[name="email"]')!;
      email.value = "old@acme.dev";
      email.dispatchEvent(new Event("input", { bubbles: true }));
      document.body.innerHTML = '<div><input name="login" type="email"><input type="password" name="pw"><button type="button" data-go>Next</button></div>';
      document.querySelector<HTMLInputElement>('input[name="login"]')!.value = "shown@acme.dev";
      document.querySelector<HTMLInputElement>('input[name="pw"]')!.value = "n3w-pass";
      click();
      await nextTick();
      expect(captured(send)[0]).toMatchObject({ username: "shown@acme.dev" });
      controller.stop();
    });

    it("forgets the first step's username after a while", async () => {
      const { controller, send } = setup(STEP1);
      const email = document.querySelector<HTMLInputElement>('input[name="email"]')!;
      email.value = "alex@acme.dev";
      email.dispatchEvent(new Event("input", { bubbles: true }));
      const later = Date.now() + 6 * 60_000;
      const spy = vi.spyOn(Date, "now").mockReturnValue(later);
      document.body.innerHTML = STEP2;
      document.querySelector<HTMLInputElement>('input[name="pw"]')!.value = "n3w-pass";
      click();
      await nextTick();
      spy.mockRestore();
      expect(captured(send)[0]).toMatchObject({ username: "" });
      controller.stop();
    });

    it("does not remember what was typed in a search box or a sign-up form", async () => {
      const { controller, send } = setup('<input name="q" type="search"><form><input name="email" type="email"><input type="password" autocomplete="new-password"></form>');
      for (const name of ["q", "email"]) {
        const field = document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
        field.value = "typed@acme.dev";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      document.body.innerHTML = STEP2;
      document.querySelector<HTMLInputElement>('input[name="pw"]')!.value = "n3w-pass";
      click();
      await nextTick();
      expect(captured(send)[0]).toMatchObject({ username: "" });
      controller.stop();
    });
  });

  describe("the page's own icon", () => {
    const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const submitForm = async () => {
      typed();
      document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await nextTick();
    };

    it("is read as soon as a page has a password box, and goes along with the submitted login", async () => {
      const readIcon = vi.fn(async () => PNG);
      const { controller, send } = setup(LOGIN, { readIcon });
      await nextTick();
      expect(readIcon).toHaveBeenCalledTimes(1);
      await submitForm();
      expect(captured(send)[0]).toMatchObject({ type: "capture_submit", icon: PNG });
      controller.stop();
    });

    it("is not read on a page with nothing to sign in to", async () => {
      const readIcon = vi.fn(async () => PNG);
      const { controller } = setup('<form><input name="q" type="search"></form>', { readIcon });
      focus('input[name="q"]');
      await nextTick();
      expect(readIcon).not.toHaveBeenCalled();
      controller.stop();
    });

    it("is read when a password box appears later and is focused, and only once", async () => {
      const readIcon = vi.fn(async () => PNG);
      const { controller } = setup("<p>loading</p>", { readIcon });
      document.body.insertAdjacentHTML("beforeend", LOGIN);
      focus('input[name="pw"]');
      focus('input[name="pw"]');
      await nextTick();
      expect(readIcon).toHaveBeenCalledTimes(1);
      controller.stop();
    });

    it("is left out when it could not be read, and a failed read changes nothing", async () => {
      for (const readIcon of [vi.fn(async () => null), vi.fn(async () => { throw new Error("blocked"); })]) {
        const { controller, send } = setup(LOGIN, { readIcon });
        await nextTick();
        await submitForm();
        expect(captured(send)[0]).not.toHaveProperty("icon");
        controller.stop();
      }
    });

    it("never holds up the submission: one that is not ready yet is just left out", async () => {
      const readIcon = vi.fn(() => new Promise<string | null>(() => undefined));
      const { controller, send } = setup(LOGIN, { readIcon });
      await submitForm();
      expect(captured(send)).toHaveLength(1);
      expect(captured(send)[0]).not.toHaveProperty("icon");
      controller.stop();
    });
  });

  it("also on Enter in a field and on a click of the submit button", async () => {
    const { controller, send } = setup(LOGIN.replace("</form>", '<button type="submit">Go</button></form>'));
    typed();
    document.querySelector('input[name="pw"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    document.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await nextTick();
    expect(captured(send)).toHaveLength(1); // Enter, click and submit are one submission
    controller.stop();
  });

  it("sends the new password of a sign-up or a change-password form, and says it is a change", async () => {
    const { controller, send } = setup('<form><input type="password" name="old"><input type="password" autocomplete="new-password" name="fresh"></form>');
    document.querySelector<HTMLInputElement>('input[name="old"]')!.value = "old-pass";
    document.querySelector<HTMLInputElement>('input[name="fresh"]')!.value = "fresh-pass";
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true }));
    await nextTick();
    expect(captured(send)).toEqual([{ type: "capture_submit", username: "", password: "fresh-pass", changing: true, hints: {} }]);
    controller.stop();
  });

  it("sends nothing for an empty password, a search box or a card form", async () => {
    const { controller, send } = setup(LOGIN);
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true }));
    controller.stop();
    const second = setup('<form><input type="search" name="q"></form><form id="c"><input autocomplete="cc-number"></form>');
    document.querySelector("#c")!.dispatchEvent(new Event("submit", { bubbles: true }));
    await nextTick();
    expect(captured(send)).toEqual([]);
    expect(captured(second.send)).toEqual([]);
    second.controller.stop();
  });

  it("shows the bar when the background says there is something to save, only in the top frame", async () => {
    const send = vi.fn(async (message: unknown) => ({ ok: true as const, data: (message as { type: string }).type === "frame_context" ? { bar: true } : null }));
    const { controller } = setup("<p>welcome</p>", { send });
    await controller.checkBar();
    expect(controller.barOpen).toBe(true);
    await controller.receive({ type: "hide_bar" });
    expect(controller.barOpen).toBe(false);
    controller.stop();
  });

  it("shows no bar when the background refuses to open it", async () => {
    const send = vi.fn(async (message: unknown) => {
      const type = (message as { type: string }).type;
      return type === "open_bar" ? { ok: false as const, error: "forbidden" } : { ok: true as const, data: { bar: true } };
    });
    const { controller } = setup("<p>welcome</p>", { send });
    await controller.checkBar();
    expect(controller.barOpen).toBe(false);
    controller.stop();
  });
});
