// The page side of autofill. It shows a small icon in fields it can fill, opens the inline
// menu (a frame of our own page) under the field, and fills a field when the background says
// the person picked something. It holds no keys, never learns the list of items, and asks the
// background for a secret only after being told about a click in the menu.
import type { FillData, GeneratedPassword, MenuKind, PushedMessage, Reply } from "../background/messages";
import { copyToClipboard } from "./clipboard";
import { classifyField, detectForms, isVisible, type FieldKind, type FormGroup } from "./detect";
import { fillCard, fillGenerated, fillLogin, fillOtp } from "./fill";
import { readSiteHints } from "./siteHints";
import { readSiteIcon } from "./siteIcon";

export type Env = {
  doc: Document;
  /** Sends a message to the background. */
  send: (message: unknown) => Promise<Reply | undefined>;
  menuUrl: string;
  barUrl: string;
  confirm: (text: string) => boolean;
  isVisible?: (element: HTMLElement) => boolean;
  /** Reads the page's own small icon (a PNG data URL), or null. Defaults to reading the page. */
  readIcon?: (doc: Document) => Promise<string | null>;
  /** Copies text to the clipboard. Defaults to the browser's own. */
  copy?: (text: string) => Promise<boolean>;
};

/** The icon in a field is a key (open the menu) or a spark (generate a password). */
type IconKind = MenuKind | "generate";

const KEY_PATH =
  "M280-240q-100 0-170-70T40-480q0-100 70-170t170-70q78 0 131.5 37.5T491-583h429v206H814v137H628v-137H491q-26 62-79.5 99.5T280-240Zm0-60q71 0 116.5-47t53.5-90h242v137h62v-137h106v-86H450q-8-43-53.5-90T280-660q-75 0-127.5 52.5T100-480q0 75 52.5 127.5T280-300Zm0-112q29 0 48.5-19.5T348-480q0-29-19.5-48.5T280-548q-29 0-48.5 19.5T212-480q0 29 19.5 48.5T280-412Zm0-68Z";

// A four-pointed spark, in the same 960 unit box as the key.
const SPARK_PATH = "M480-880C500-640 640-500 880-480C640-460 500-320 480-80C460-320 320-460 80-480C320-500 460-640 480-880Z";

const NOTE_MS = 6000;
const MENU_WIDTH = 300;
const ICON_SIZE = 22;

/** How long a username typed in a sign-in's first step is kept for the password step. */
const USERNAME_MEMORY_MS = 5 * 60_000;

const SIGN_IN_WORDS = /^(next|continue|submit|verify|unlock|sign ?in|log ?in|login|log on|sign on)\b/;
const NOT_SIGN_IN = /\b(with|passkey|forgot|create|sign ?up|register|cancel|back|show|hide|toggle|visib)/;

/**
 * Whether a click was on something that signs in. A submit button always counts. Many pages (Google,
 * Microsoft, most single-page apps) draw their own "Next" with no form to submit, as a button of
 * type "button" or an element that only plays one, so those count when what they say is a sign-in.
 */
export function isSignInButton(target: Element): boolean {
  if (target.closest('button[type="submit"], input[type="submit"], button:not([type])')) return true;
  const control = target.closest('button, input[type="button"], [role="button"]');
  if (!control) return false;
  const label = (control.getAttribute("aria-label") || (control instanceof HTMLInputElement ? control.value : "") || control.textContent || control.getAttribute("title") || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40)
    .toLowerCase();
  return SIGN_IN_WORDS.test(label) && !NOT_SIGN_IN.test(label);
}

/** The element that has focus, looking inside open shadow roots. */
function focusedElement(doc: Document): Element | null {
  let element = doc.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

/** What menu a field gets, if any. A new-password field gets none: there is nothing saved for it. */
export function menuKindFor(kind: FieldKind): MenuKind | null {
  if (kind === "username" || kind === "password") return "login";
  if (kind === "otp") return "otp";
  if (kind.startsWith("cc_")) return "card";
  return null;
}

export class AutofillController {
  private icon: { host: HTMLElement; button: HTMLButtonElement; target: HTMLInputElement; kind: IconKind } | null = null;
  /** The little note shown after a password was generated (or could not be). */
  private note: { host: HTMLElement; text: string; timer: number | undefined } | null = null;
  private generating = false;
  private menu: { host: HTMLElement; frame: HTMLIFrameElement; target: HTMLInputElement; kind: MenuKind } | null = null;
  private bar: HTMLElement | null = null;
  private lastCapture: { key: string; at: number } | null = null;
  /** The page's own icon, once read. It is read ahead of a sign-in so it is ready at submit. */
  private siteIcon: string | null = null;
  private siteIconStarted = false;
  /** What was typed in the username box of a sign-in's first step, for a second step that has only a password. */
  private lastUsername: { value: string; at: number } | null = null;
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly env: Env) {}

  start(): void {
    const { doc } = this.env;
    const on = <K extends keyof DocumentEventMap>(type: K, handler: (event: DocumentEventMap[K]) => void) => {
      doc.addEventListener(type, handler as EventListener, true);
      this.cleanups.push(() => doc.removeEventListener(type, handler as EventListener, true));
    };
    on("focusin", (event) => {
      if (event.target instanceof HTMLInputElement && event.target.type === "password") this.warmSiteIcon();
      this.offerIcon(event.composedPath()[0]);
    });
    on("input", (event) => this.rememberUsername(event.composedPath()[0]));
    on("keydown", (event) => {
      if (event.key === "Escape" && (this.menu || this.icon)) this.closeMenu();
      if (event.key === "ArrowDown" && this.icon && event.target === this.icon.target) void this.openMenu();
    });
    on("pointerdown", (event) => {
      const path = event.composedPath();
      if (this.menu && !path.includes(this.menu.host) && !(this.icon && path.includes(this.icon.host))) this.closeMenu();
    });
    on("scroll", () => this.reposition());
    on("submit", (event) => this.onSubmit(event.target as Element | null));
    on("keydown", (event) => {
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) this.onSubmit(event.target);
    });
    on("click", (event) => {
      const target = event.composedPath()[0];
      // A page that focused its field before this script started sends no focus event for it, and
      // clicking a field that already has focus sends none either: a click is the second chance.
      this.offerIcon(target);
      if (target instanceof Element && isSignInButton(target)) this.onSubmit(target);
    });
    // Many sign-in pages focus their first field themselves, before this script runs: no focus
    // event will ever come for it, so look at what has focus now.
    this.offerIcon(focusedElement(doc));
    // After a sign-in the next page loads fresh: show the bar there if something was captured.
    if (this.isTop()) void this.checkBar();
    // A page with a password box may be signed in to: have its icon ready, since the page may be
    // gone the moment the form is submitted.
    if (doc.querySelector('input[type="password"]')) this.warmSiteIcon();
    const win = doc.defaultView;
    win?.addEventListener("resize", () => this.reposition());
    win?.addEventListener("scroll", () => this.reposition(), true);
  }

  stop(): void {
    this.cleanups.forEach((cleanup) => cleanup());
    this.cleanups.length = 0;
    this.closeMenu();
    this.removeIcon();
    this.clearNote();
    this.hideBar();
  }

  /** Which icon is showing, for tests: the key, a spark, or none. */
  get iconKind(): IconKind | null {
    return this.icon?.kind ?? null;
  }

  /** What the note says, for tests: it sits in a closed shadow root. */
  get toastText(): string | null {
    return this.note?.text ?? null;
  }

  /** The background pushed something for this frame. */
  async receive(message: PushedMessage): Promise<void> {
    if (message.type === "resize_menu" && this.menu) this.menu.frame.style.height = `${message.height}px`;
    else if (message.type === "hide_menu") this.closeMenu();
    else if (message.type === "hide_bar") this.hideBar();
    else if (message.type === "fill") await this.fill(message.itemId, message.token, message.intent);
  }

  // --- save prompt ----------------------------------------------------------------

  private isTop(): boolean {
    const win = this.env.doc.defaultView;
    return !win || win.top === win;
  }

  /** Reads the page's icon once. It never delays or breaks anything: no icon is just no icon. */
  private warmSiteIcon(): void {
    if (this.siteIconStarted) return;
    this.siteIconStarted = true;
    const read = this.env.readIcon ?? readSiteIcon;
    void read(this.env.doc)
      .then((icon) => {
        this.siteIcon = icon;
      })
      .catch(() => undefined);
  }

  /** The first step of a two-step sign-in: keep the username for the step that asks for the password. */
  private rememberUsername(target: EventTarget | null | undefined): void {
    if (!(target instanceof HTMLInputElement) || !target.value || classifyField(target) !== "username") return;
    if (this.groupOf(target)?.kind !== "login") return;
    this.lastUsername = { value: target.value, at: Date.now() };
  }

  /** A form was submitted (button, Enter or submit event). Tell the background what was typed. */
  private onSubmit(origin: Element | null): void {
    if (!origin) return;
    const form = origin.closest("form");
    const groups = detectForms(this.env.doc, { isVisible: this.env.isVisible ?? isVisible });
    const forSignIn = (candidate: FormGroup) => candidate.kind === "login" || candidate.kind === "signup" || candidate.kind === "change_password";
    const passwordOf = (candidate: FormGroup) => candidate.newPassword[0]?.value || candidate.password?.value || "";
    let group = groups.find((candidate) => (form ? candidate.form === form : candidate.form === null || candidate.fields.some((f) => f.element === origin)));
    if (!group && !form) {
      // A "Next" drawn outside the form it belongs to: the one sign-in form with a password typed in is it.
      const filled = groups.filter((candidate) => forSignIn(candidate) && passwordOf(candidate));
      if (filled.length === 1) group = filled[0];
    }
    if (!group || !forSignIn(group)) return;
    const typed = group.username?.value ?? "";
    const password = passwordOf(group);
    if (!password) {
      // The username step: nothing to save yet, but the next step will need the name.
      if (group.kind === "login" && typed) this.lastUsername = { value: typed, at: Date.now() };
      return;
    }
    const username = typed || (this.lastUsername && Date.now() - this.lastUsername.at < USERNAME_MEMORY_MS ? this.lastUsername.value : "");
    // A click, Enter and the form's own submit event are one submission.
    const key = `${username}\u0000${password}`;
    const now = Date.now();
    if (this.lastCapture && this.lastCapture.key === key && now - this.lastCapture.at < 1000) return;
    this.lastCapture = { key, at: now };
    void this.env
      .send({ type: "capture_submit", username, password, changing: group.kind === "change_password", hints: readSiteHints(this.env.doc), ...(this.siteIcon ? { icon: this.siteIcon } : {}) })
      .then(() => {
        // A page that does not reload (a single-page app) is still here shortly after.
        const win = this.env.doc.defaultView;
        win?.setTimeout(() => void this.checkBar(), 1500);
      });
  }

  async checkBar(): Promise<void> {
    if (!this.isTop() || this.bar) return;
    const context = await this.env.send({ type: "frame_context" });
    if (!context?.ok || !(context.data as { bar?: boolean } | null)?.bar) return;
    const open = await this.env.send({ type: "open_bar" });
    if (!open?.ok) return;
    const { doc } = this.env;
    const host = doc.createElement("div");
    host.style.cssText = "all:initial;position:fixed;top:12px;right:12px;z-index:2147483647;";
    const shadow = host.attachShadow({ mode: "closed" });
    const frame = doc.createElement("iframe");
    frame.src = this.env.barUrl;
    frame.title = "MyVault";
    frame.setAttribute("allowtransparency", "true");
    frame.style.cssText = "all:initial;display:block;border:0;width:340px;height:176px;background:transparent;color-scheme:normal;";
    shadow.append(frame);
    doc.documentElement.append(host);
    this.bar = host;
  }

  get barOpen(): boolean {
    return this.bar !== null;
  }

  hideBar(): void {
    this.bar?.remove();
    this.bar = null;
  }

  // --- icon -----------------------------------------------------------------------

  /** Shows the icon in a field that can be filled, and takes it away from one that cannot. */
  private offerIcon(target: EventTarget | null | undefined): void {
    if (!(target instanceof HTMLInputElement)) return;
    if (this.menu && target === this.menu.target) return;
    if (this.icon && this.icon.target === target && this.icon.host.isConnected) return;
    const group = this.groupOf(target);
    const field = group?.fields.find((candidate) => candidate.element === target);
    if (!group || !field) {
      this.removeIcon();
      return;
    }
    // A new password is made, not looked up: a sign-up or change-password form's new boxes get the spark.
    if ((group.kind === "signup" || group.kind === "change_password") && group.newPassword.includes(target)) {
      this.showIcon(target, "generate");
      return;
    }
    const kind = menuKindFor(field.kind);
    if (!kind || group.kind === "signup") {
      this.removeIcon();
      return;
    }
    this.showIcon(target, kind);
  }

  private groupOf(target: HTMLInputElement): FormGroup | undefined {
    return detectForms(this.env.doc, { isVisible: this.env.isVisible ?? isVisible }).find((group) =>
      group.fields.some((field) => field.element === target),
    );
  }

  private showIcon(target: HTMLInputElement, kind: IconKind): void {
    this.removeIcon();
    const { doc } = this.env;
    const host = doc.createElement("div");
    host.style.cssText = "all:initial;position:fixed;z-index:2147483646;";
    const shadow = host.attachShadow({ mode: "closed" });
    const button = doc.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", kind === "generate" ? "Generate a strong password" : "Open MyVault");
    if (kind === "generate") button.title = "Generate a strong password";
    button.style.cssText = `all:initial;display:grid;place-items:center;width:${ICON_SIZE}px;height:${ICON_SIZE}px;border-radius:6px;background:#112534;cursor:pointer;`;
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 -960 960 960");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", kind === "generate" ? SPARK_PATH : KEY_PATH);
    path.setAttribute("fill", "#ecf1ff");
    svg.append(path);
    button.append(svg);
    // Mouse down would move focus out of the field and remove the icon before the click.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      // Only a real click makes a password: a script in the page cannot click for the person.
      if (kind === "generate") {
        if (event.isTrusted) void this.generateHere();
        return;
      }
      void this.openMenu();
    });
    shadow.append(button);
    doc.documentElement.append(host);
    this.icon = { host, button, target, kind };
    this.reposition();
  }

  private removeIcon(): void {
    this.icon?.host.remove();
    this.icon = null;
  }

  private reposition(): void {
    const viewportWidth = this.env.doc.defaultView?.innerWidth ?? 1024;
    const viewportHeight = this.env.doc.defaultView?.innerHeight ?? 768;
    if (this.icon) {
      const rect = this.icon.target.getBoundingClientRect();
      const left = Math.max(0, rect.right - ICON_SIZE - 6);
      const top = rect.top + Math.max(0, (rect.height - ICON_SIZE) / 2);
      this.icon.host.style.left = `${left}px`;
      this.icon.host.style.top = `${top}px`;
    }
    if (this.menu) {
      const rect = this.menu.target.getBoundingClientRect();
      const left = Math.min(Math.max(0, rect.left), Math.max(0, viewportWidth - MENU_WIDTH - 8));
      const below = rect.bottom + 4;
      const top = below + 80 > viewportHeight ? Math.max(0, rect.top - 4 - 80) : below;
      this.menu.host.style.left = `${left}px`;
      this.menu.host.style.top = `${top}px`;
    }
  }

  // --- generate -------------------------------------------------------------------

  /**
   * The person clicked the spark. The background makes the password and keeps it as a login; this
   * only fills the page's boxes, copies it, and says what happened. The password reaches the page
   * the same way a saved one does: through a one-use token, never in the reply to the first ask.
   */
  async generateHere(): Promise<void> {
    const icon = this.icon;
    if (!icon || icon.kind !== "generate" || this.generating) return;
    const target = icon.target;
    const group = this.groupOf(target);
    if (!group) return;
    this.generating = true;
    try {
      const reply = await this.env.send({
        type: "generate_for_field",
        username: group.username?.value ?? "",
        hints: readSiteHints(this.env.doc),
        ...(this.siteIcon ? { icon: this.siteIcon } : {}),
      });
      if (!reply?.ok) {
        this.say(reply && reply.error === "locked" ? "Unlock MyVault to generate a password." : "MyVault could not generate a password here.");
        return;
      }
      const made = reply.data as GeneratedPassword;
      const secret = await this.env.send({ type: "fill_request", itemId: made.itemId, token: made.token });
      const data = secret?.ok ? (secret.data as FillData) : null;
      const current = this.groupOf(target);
      if (data?.kind !== "generated" || !current || fillGenerated(current, data.password) === 0) {
        this.say("MyVault could not generate a password here.");
        return;
      }
      const copied = await (this.env.copy ?? ((text: string) => copyToClipboard(this.env.doc, text)))(data.password);
      const done = copied ? "filled and copied" : "filled (not copied)";
      this.say(
        made.saved === "failed"
          ? `Strong password ${done}. MyVault could not save it, so keep it safe.`
          : made.saved === "updated"
            ? `New strong password ${done}. The one saved to MyVault was replaced.`
            : `Strong password ${done}, and saved to MyVault.`,
      );
    } finally {
      this.generating = false;
    }
  }

  /**
   * A note in the top right corner, where a browser puts its own notices and where it covers no
   * field of the form. It sits in a closed shadow root and is built from text only.
   */
  private say(text: string): void {
    this.clearNote();
    const { doc } = this.env;
    const host = doc.createElement("div");
    host.style.cssText = "all:initial;position:fixed;top:12px;right:12px;z-index:2147483645;";
    const box = doc.createElement("div");
    box.setAttribute("role", "status");
    box.style.cssText = "font:13px/1.4 system-ui,-apple-system,sans-serif;max-width:300px;padding:10px 12px;border-radius:8px;background:#112534;color:#ecf1ff;box-shadow:0 6px 20px rgba(0,0,0,.3);";
    box.textContent = text;
    host.attachShadow({ mode: "closed" }).append(box);
    doc.documentElement.append(host);
    this.note = { host, text, timer: doc.defaultView?.setTimeout(() => this.clearNote(), NOTE_MS) };
  }

  private clearNote(): void {
    if (this.note?.timer !== undefined) this.env.doc.defaultView?.clearTimeout(this.note.timer);
    this.note?.host.remove();
    this.note = null;
  }

  // --- menu -----------------------------------------------------------------------

  async openMenu(): Promise<void> {
    if (!this.icon || this.icon.kind === "generate") return;
    const { target, kind } = this.icon;
    this.closeMenu();
    const rect = target.getBoundingClientRect();
    // The background learns which frame and page opened the menu from the browser, not from us.
    const reply = await this.env.send({ type: "open_menu", kind, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } });
    if (!reply?.ok) return;

    const { doc } = this.env;
    const host = doc.createElement("div");
    host.style.cssText = "all:initial;position:fixed;z-index:2147483647;";
    const shadow = host.attachShadow({ mode: "closed" });
    const frame = doc.createElement("iframe");
    frame.src = this.env.menuUrl;
    frame.title = "MyVault";
    frame.setAttribute("allowtransparency", "true");
    frame.style.cssText = `all:initial;display:block;border:0;width:${MENU_WIDTH}px;height:64px;background:transparent;color-scheme:normal;`;
    shadow.append(frame);
    doc.documentElement.append(host);
    this.menu = { host, frame, target, kind };
    this.reposition();
  }

  /** The menu frame, for tests: it sits in a closed shadow root a test cannot reach. */
  get menuFrame(): HTMLIFrameElement | null {
    return this.menu?.frame ?? null;
  }

  closeMenu(): void {
    this.menu?.host.remove();
    this.menu = null;
  }

  // --- filling --------------------------------------------------------------------

  private async fill(itemId: string, token: string, intent: MenuKind): Promise<void> {
    const target = this.menu?.target ?? this.icon?.target ?? this.targetFor(intent);
    this.closeMenu();
    if (!target) return;
    const group = this.groupOf(target);
    if (!group) return;
    if (!this.safeToFill()) return;

    const reply = await this.env.send({ type: "fill_request", itemId, token });
    if (!reply?.ok) return;
    const data = reply.data as FillData;
    if (data.kind !== intent) return;
    if (data.kind === "login") fillLogin(group, data);
    else if (data.kind === "otp") fillOtp(group, data.code);
    else fillCard(group.fields, data);
  }

  /**
   * Where a fill goes when no menu or icon led to it: the popup's Autofill button, the shortcut
   * and the right-click menu all arrive without anyone having clicked into a field. Only a form
   * that fits what was picked counts (a sign-in form for a login, never a sign-up or search box),
   * and one with a password wins over a first step with only a username.
   */
  private targetFor(intent: MenuKind): HTMLInputElement | null {
    const { doc } = this.env;
    const fits = (group: FormGroup) => (intent === "login" ? group.kind === "login" : intent === "otp" ? group.otp !== undefined : group.kind === "card");
    const groups = detectForms(doc, { isVisible: this.env.isVisible ?? isVisible }).filter(fits);
    const active = doc.activeElement;
    const group = groups.find((candidate) => candidate.fields.some((field) => field.element === active)) ?? groups.find((candidate) => candidate.password) ?? groups[0];
    if (!group) return null;
    if (intent === "login") return group.password ?? group.username ?? null;
    if (intent === "otp") return group.otp ?? null;
    return group.fields.find((field) => field.kind === "cc_number")?.element ?? null;
  }

  /** Asks first on a page without HTTPS or in a frame of another site, where the person may not
   *  expect their secrets to go. */
  private safeToFill(): boolean {
    const win = this.env.doc.defaultView;
    if (!win) return true;
    if (win.location.protocol === "http:" && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(win.location.hostname)) {
      if (!this.env.confirm("This page is not secure (no HTTPS). Fill anyway?")) return false;
    }
    const crossOrigin = (() => {
      try {
        return win.top !== null && win.top !== win && win.top.location.origin !== win.location.origin;
      } catch {
        return true; // reading the top page's address was refused: it is another site
      }
    })();
    if (crossOrigin && !this.env.confirm("This form is embedded from a different site than the page around it. Fill anyway?")) return false;
    return true;
  }
}
