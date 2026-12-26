// The only door into the background. Every message is authorized by who sent it, using
// facts the browser attaches (`sender`), never anything the message claims about itself.
//
//  - Our own pages (popup, settings, our iframes in web pages): the sender URL is on this
//    extension's origin. These may use the vault.
//  - Content scripts (inside web pages): the sender is a tab frame on http(s). They may
//    ask four narrow questions, always about their own frame's origin. They can never list,
//    search or read items, and get a password only for one item the person just chose.
import type { Browser } from "wxt/browser";

import type { Core } from "./core";
import type { VaultIndex } from "./index";
import type { ItemsService } from "./items";
import { SavePrompts } from "./capture";
import { anyUrlMatches } from "./match";
import {
  CONTENT_TYPES,
  EXTENSION_TYPES,
  type ContentMessage,
  type ExtensionMessage,
  type FillData,
  type GeneratedPassword,
  type MenuKind,
  type PasswordOptions,
  type PushedMessage,
  type Reply,
} from "./messages";
import { SessionError, type VaultSession } from "./session";
import { cleanIcon } from "./siteIcon";
import { cleanHints, siteNameFor } from "./siteName";
import { getSettings, updateSettings } from "./settings";
import type { SyncEngine } from "./sync";

type Sender = Pick<Browser.runtime.MessageSender, "id" | "url" | "tab" | "frameId">;

export const FILL_TOKEN_LIFETIME_MS = 15_000;

/** A one-use pass to a secret. `generate` tokens carry the password the background just made; the rest point at a saved item. */
type FillToken = { itemId: string; tabId: number; frameId: number; intent: MenuKind | "generate"; expires: number; secret?: string };

/** What a generated password is made of. Long, and every kind of character. */
const GENERATED_PASSWORD: PasswordOptions = { length: 20, uppercase: true, lowercase: true, digits: true, symbols: true };
/** A second click in the same sign-up form within this long replaces the saved password, not adds a login. */
const GENERATED_LOGIN_LIFETIME_MS = 30 * 60_000;

/** Which frame of which tab opened the inline menu, and for what. The menu iframe cannot change it. */
type MenuContext = { frameId: number; url: string; kind: MenuKind; at: number };

type Deps = {
  core: () => Promise<Core>;
  runtimeId: string;
  /** e.g. "chrome-extension://abc/" or "moz-extension://uuid/" */
  extensionBase: string;
  session: VaultSession;
  items: ItemsService;
  index: VaultIndex;
  sync: SyncEngine;
  openPopup?: () => Promise<void>;
  /** Sends a message to one frame of a tab. False when nothing in the page is listening. */
  deliver?: (tabId: number, frameId: number, message: PushedMessage) => Promise<boolean>;
  /** Puts our content script into a tab's top frame. False if the browser refuses. */
  inject?: (tabId: number) => Promise<boolean>;
  now?: () => number;
};

const fail = (error: string): Reply => ({ ok: false, error });
const done = <T>(data: T): Reply<T> => ({ ok: true, data });

export class Router {
  private tokens = new Map<string, FillToken>();
  readonly prompts: SavePrompts;
  private menus = new Map<number, MenuContext>();
  /** The login last filled in each tab, so its one-time code is offered first on the next page. */
  private recentLogin = new Map<number, { itemId: string; at: number }>();
  /** The login saved for the password last generated in each tab, so another click edits it. */
  private generated = new Map<number, { itemId: string; origin: string; at: number }>();

  constructor(private readonly deps: Deps) {
    this.prompts = new SavePrompts({ session: deps.session, items: deps.items, index: deps.index, deliver: deps.deliver, now: deps.now });
  }

  /** The one function registered with `runtime.onMessage`. Resolves to the reply. */
  async handle(message: unknown, sender: Sender): Promise<Reply> {
    const type = (message as { type?: unknown } | null)?.type;
    if (typeof type !== "string") return fail("bad_message");

    if (this.isExtensionPage(sender)) {
      if (!EXTENSION_TYPES.has(type)) return fail("bad_message");
      if (type.startsWith("menu_") && !this.isFrameOf(sender, "inline-menu.html")) return fail("forbidden");
      if (type.startsWith("bar_") && !this.isFrameOf(sender, "save-bar.html")) return fail("forbidden");
      return this.extension(message as ExtensionMessage, sender);
    }
    if (this.isContentFrame(sender)) {
      if (!CONTENT_TYPES.has(type)) return fail("forbidden");
      return this.content(message as ContentMessage, sender);
    }
    return fail("forbidden");
  }

  // --- who is asking ---------------------------------------------------------------

  /** Our own page. A content script has our `id` too, but its `url` is the web page's. */
  private isExtensionPage(sender: Sender): boolean {
    return sender.id === this.deps.runtimeId && typeof sender.url === "string" && sender.url.startsWith(this.deps.extensionBase);
  }

  /** One of our own pages shown in a frame of a web page (the inline menu, the save bar). */
  private isFrameOf(sender: Sender, page: string): boolean {
    return (
      typeof sender.tab?.id === "number" &&
      sender.tab.id >= 0 &&
      (sender.frameId ?? 0) > 0 &&
      typeof sender.url === "string" &&
      sender.url.startsWith(`${this.deps.extensionBase}${page}`)
    );
  }

  /** A frame of a web page, as reported by the browser. */
  private isContentFrame(sender: Sender): boolean {
    if (sender.id !== this.deps.runtimeId || !sender.tab?.id || sender.tab.id < 0 || !sender.url) return false;
    return /^https?:\/\//.test(sender.url) && !sender.url.startsWith(this.deps.extensionBase);
  }

  // --- our own pages ---------------------------------------------------------------

  private async extension(message: ExtensionMessage, sender: Sender): Promise<Reply> {
    const { session, items, sync } = this.deps;
    try {
      switch (message.type) {
        case "status":
          return done({ ...session.status(), sync: await sync.status() });
        case "sign_in":
          await session.signIn(message.email, message.password);
          return done(session.status());
        case "unlock":
          await session.unlock(message.password);
          return done(session.status());
        case "lock":
          await session.lock();
          return done(session.status());
        case "sign_out":
          await session.signOut();
          return done(session.status());
        case "list":
          return done(items.list());
        case "matches": {
          const mode = (await getSettings()).matchMode;
          return done(items.list().filter((entry) => anyUrlMatches(entry.urls, message.url, mode)));
        }
        case "view":
          return done(await items.view(message.id));
        case "totp":
          return done(await items.totp(message.id, Math.floor(this.now() / 1000)));
        case "create":
          return await this.invalidAsCode(async () => done({ id: await items.create(message.fields) }));
        case "update":
          return await this.invalidAsCode(async () => {
            await items.update(message.id, message.edit);
            return done(null);
          });
        case "generate_password": {
          session.unlocked();
          const core = await this.deps.core();
          const options = JSON.stringify(message.options);
          return done({ password: core.generate_password(options), bits: core.options_entropy_bits(options) });
        }
        case "password_strength":
          return done({ bits: (await this.deps.core()).password_entropy_bits(String(message.password)) });
        case "check_totp":
          try {
            return done({ secret: (await this.deps.core()).normalize_totp_secret(String(message.secret)) });
          } catch {
            return fail("invalid_totp");
          }
        case "remove":
          await items.remove(message.id);
          return done(null);
        case "trash_list":
          return done(await items.listTrash());
        case "trash":
          await items.moveToTrash(message.id);
          return done(null);
        case "restore":
          await items.restore(message.id);
          return done(null);
        case "remove_forever":
          await items.removeForever(message.id);
          return done(null);
        case "trash_empty":
          return done(await items.emptyTrash());
        case "used_by":
          return done(await items.usedBy(message.id));
        case "old_password":
          return done({ password: await items.oldPassword(message.id, message.changedAt) });
        case "old_passwords_clear":
          await items.clearOldPasswords(message.id);
          return done(null);
        case "sync_now":
          return done(await sync.syncNow());
        case "sync_status":
          return done(await sync.status());
        case "get_settings":
          return done(await getSettings());
        case "set_settings":
          return done(await updateSettings(message.settings));
        case "menu_state":
          return await this.menuState(sender.tab!.id!);
        case "menu_pick":
          return await this.menuPick(sender.tab!.id!, message.itemId);
        case "menu_size":
          return await this.menuPush(sender.tab!.id!, { type: "resize_menu", height: Math.max(40, Math.min(360, Math.round(Number(message.height)) || 40)) });
        case "menu_close":
          return await this.menuPush(sender.tab!.id!, { type: "hide_menu" });
        case "bar_state": {
          this.deps.session.status();
          const state = await this.prompts.state(sender.tab!.id!);
          return state ? done(state) : fail("forbidden");
        }
        case "bar_save": {
          const tab = sender.tab!.id!;
          const saved = await this.prompts.save(tab);
          await this.deps.deliver?.(tab, 0, { type: "hide_bar" });
          return saved ? done(null) : fail("forbidden");
        }
        case "bar_never":
          await this.prompts.never(sender.tab!.id!);
          await this.deps.deliver?.(sender.tab!.id!, 0, { type: "hide_bar" });
          return done(null);
        case "bar_dismiss":
          await this.prompts.clear(sender.tab!.id!);
          await this.deps.deliver?.(sender.tab!.id!, 0, { type: "hide_bar" });
          return done(null);
        case "autofill_tab":
          return await this.autofillTab(message.tabId, message.itemId);
      }
    } catch (error) {
      return fail(error instanceof SessionError ? error.code : error instanceof Error ? error.name : "error");
    }
  }

  /** The core refuses an item with bad details; say so in one code instead of its message. */
  private async invalidAsCode(run: () => Promise<Reply>): Promise<Reply> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof SessionError || (error instanceof Error && error.name === "ItemNotFoundError")) throw error;
      return fail("invalid_item");
    }
  }

  // --- the inline menu -------------------------------------------------------------

  private menuFor(tabId: number): MenuContext | null {
    const menu = this.menus.get(tabId);
    return menu && this.now() - menu.at < 5 * 60_000 ? menu : null;
  }

  /** What the open menu may offer: logins for the page that opened it, or the cards. */
  private async menuState(tabId: number): Promise<Reply> {
    const { session, items } = this.deps;
    const menu = this.menuFor(tabId);
    if (!menu) return fail("forbidden");
    const status = session.status();
    const host = new URL(menu.url).hostname;
    if (status.state !== "unlocked") return done({ state: status.state, kind: menu.kind, host, items: [] });
    const mode = (await getSettings()).matchMode;
    const entries = items.list();
    const shown =
      menu.kind === "card"
        ? entries.filter((entry) => entry.item_type === "card")
        : entries.filter((entry) => entry.item_type === "login" && anyUrlMatches(entry.urls, menu.url, mode) && (menu.kind !== "otp" || entry.has_totp));
    const recent = this.recentLogin.get(tabId);
    if (menu.kind === "otp" && recent && this.now() - recent.at < 5 * 60_000) {
      shown.sort((a, b) => Number(b.id === recent.itemId) - Number(a.id === recent.itemId));
    }
    return done({ state: "unlocked", kind: menu.kind, host, items: shown });
  }

  /** The person clicked an entry. Mint a one-use token and hand it to the frame that opened the menu. */
  private async menuPick(tabId: number, itemId: string): Promise<Reply> {
    this.deps.session.unlocked();
    const menu = this.menuFor(tabId);
    const entry = this.deps.index.get(itemId);
    if (!menu || !entry) return fail("forbidden");
    const token = crypto.randomUUID();
    this.tokens.set(token, { itemId, tabId, frameId: menu.frameId, intent: menu.kind, expires: this.now() + FILL_TOKEN_LIFETIME_MS });
    await this.deps.deliver?.(tabId, menu.frameId, { type: "fill", itemId, token, intent: menu.kind });
    return done(null);
  }

  private async menuPush(tabId: number, message: PushedMessage): Promise<Reply> {
    const menu = this.menuFor(tabId);
    if (!menu) return fail("forbidden");
    await this.deps.deliver?.(tabId, menu.frameId, message);
    return done(null);
  }

  // --- content scripts -------------------------------------------------------------

  private async content(message: ContentMessage, sender: Sender): Promise<Reply> {
    const { session } = this.deps;
    const tabId = sender.tab!.id!;
    const pageUrl = sender.url!; // the browser's word for which page this frame is
    try {
      switch (message.type) {
        case "frame_context": {
          const status = session.status();
          const bar = (sender.frameId ?? 0) === 0 && (await this.prompts.pendingFor(tabId, pageUrl));
          if (status.state !== "unlocked") return done({ state: status.state, matches: 0, bar });
          const mode = (await getSettings()).matchMode;
          const matches = this.deps.items.list().filter((entry) => entry.item_type === "login" && anyUrlMatches(entry.urls, pageUrl, mode));
          return done({ state: "unlocked", matches: matches.length, bar });
        }
        case "open_menu": {
          if (!["login", "otp", "card"].includes(message.kind)) return fail("bad_message");
          this.menus.set(tabId, { frameId: sender.frameId ?? 0, url: pageUrl, kind: message.kind, at: this.now() });
          return done(null);
        }
        case "fill_request":
          return await this.fill(message, tabId, sender.frameId ?? 0, pageUrl);
        case "capture_submit": {
          if (typeof message.username !== "string" || typeof message.password !== "string") return fail("bad_message");
          // The origin is the browser's account of the frame, never the message's.
          const origin = new URL(pageUrl).origin;
          const kept = await this.prompts.capture(tabId, origin, {
            username: message.username.slice(0, 512),
            password: message.password.slice(0, 1024),
            changing: message.changing === true,
            hints: cleanHints(message.hints),
            icon: cleanIcon(message.icon),
          });
          return done({ kept });
        }
        case "generate_for_field": {
          if (typeof message.username !== "string") return fail("bad_message");
          return await this.generateFor(tabId, sender.frameId ?? 0, pageUrl, {
            username: message.username.slice(0, 512),
            hints: cleanHints(message.hints),
            icon: cleanIcon(message.icon),
          });
        }
        case "open_bar":
          // Only the top frame shows the bar, and only if this tab has a fresh capture for its site.
          if ((sender.frameId ?? 0) !== 0 || !(await this.prompts.pendingFor(tabId, pageUrl))) return fail("forbidden");
          return done(null);
        case "open_popup":
          await this.deps.openPopup?.();
          return done(null);
      }
    } catch (error) {
      return fail(error instanceof SessionError ? error.code : error instanceof Error ? error.name : "error");
    }
  }

  /** A secret leaves the background only for a token the person's click created. */
  private async fill(message: Extract<ContentMessage, { type: "fill_request" }>, tabId: number, frameId: number, pageUrl: string): Promise<Reply<FillData> | Reply> {
    const grant = this.tokens.get(message.token);
    this.tokens.delete(message.token); // one use, success or not
    if (!grant || grant.expires < this.now()) return fail("forbidden");
    if (grant.tabId !== tabId || grant.frameId !== frameId || grant.itemId !== message.itemId) return fail("forbidden");

    if (grant.intent === "generate") {
      this.deps.session.unlocked();
      return grant.secret ? done<FillData>({ kind: "generated", password: grant.secret }) : fail("forbidden");
    }

    this.deps.session.unlocked();
    if (!this.deps.index.get(grant.itemId)) return fail("forbidden"); // deleted, or in the trash by now
    const item = await this.deps.items.view(grant.itemId);
    const mode = (await getSettings()).matchMode;
    const urls = Array.isArray(item.urls) ? (item.urls as string[]) : [];
    const text = (value: unknown) => (typeof value === "string" ? value : "");

    if (grant.intent === "card") {
      // A card is not tied to a site, so the page must at least be a secure one.
      if (item.type !== "card" || !/^https:/.test(pageUrl)) return fail("forbidden");
      return done<FillData>({
        kind: "card",
        cardholder_name: text(item.cardholder_name),
        number: text(item.number),
        exp_month: text(item.exp_month),
        exp_year: text(item.exp_year),
        code: text(item.code),
      });
    }
    // Logins and codes: the page asking must be the page this login belongs to.
    if (item.type !== "login" || !anyUrlMatches(urls, pageUrl, mode)) return fail("forbidden");
    if (grant.intent === "otp") {
      const { code } = await this.deps.items.totp(grant.itemId, Math.floor(this.now() / 1000));
      return done<FillData>({ kind: "otp", code });
    }
    this.recentLogin.set(tabId, { itemId: grant.itemId, at: this.now() });
    return done<FillData>({ kind: "login", username: text(item.username), password: text(item.password) });
  }

  /**
   * The person clicked the generate icon in a sign-up form. Make a strong password, keep it as a
   * login for the site straight away (so it is not lost if the site's own save prompt never
   * comes), and give the page a token to fetch it with. A second click in the same form
   * replaces that login's password rather than adding another.
   */
  private async generateFor(
    tabId: number,
    frameId: number,
    pageUrl: string,
    input: { username: string; hints: ReturnType<typeof cleanHints>; icon: ReturnType<typeof cleanIcon> },
  ): Promise<Reply<GeneratedPassword>> {
    this.deps.session.unlocked();
    const origin = new URL(pageUrl).origin;
    const core = await this.deps.core();
    const password = core.generate_password(JSON.stringify(GENERATED_PASSWORD));
    const kept = await this.keepGenerated(tabId, origin, password, input);
    const token = crypto.randomUUID();
    this.tokens.set(token, { itemId: kept.itemId, tabId, frameId, intent: "generate", expires: this.now() + FILL_TOKEN_LIFETIME_MS, secret: password });
    return done({ token, itemId: kept.itemId, saved: kept.saved, name: kept.name });
  }

  private async keepGenerated(
    tabId: number,
    origin: string,
    password: string,
    input: { username: string; hints: ReturnType<typeof cleanHints>; icon: ReturnType<typeof cleanIcon> },
  ): Promise<{ itemId: string; saved: GeneratedPassword["saved"]; name: string }> {
    const { items, index } = this.deps;
    const name = siteNameFor(origin, input.hints);
    try {
      const known = this.generated.get(tabId);
      const entry = known && known.origin === origin && this.now() - known.at < GENERATED_LOGIN_LIFETIME_MS ? index.get(known.itemId) : undefined;
      if (known && entry) {
        await items.update(known.itemId, { password, ...(input.username && !entry.username ? { username: input.username } : {}) });
        this.generated.set(tabId, { ...known, at: this.now() });
        return { itemId: known.itemId, saved: "updated", name: entry.name };
      }
      const itemId = await items.create({
        type: "login",
        name,
        username: input.username,
        password,
        urls: [origin],
        notes: "",
        totp: "",
        folder_id: null,
        ...(input.icon ? { icon: input.icon } : {}),
      });
      this.generated.set(tabId, { itemId, origin, at: this.now() });
      return { itemId, saved: "created", name };
    } catch {
      return { itemId: "", saved: "failed", name };
    }
  }

  /**
   * The popup's Autofill button: fill the open tab's top frame with this login.
   *
   * If nothing in the page is listening (the browser has not let our script run there yet), put
   * the script in and try once more: the click that got us here is what lets the browser allow
   * that. If it still cannot be reached, say so, so the person is told instead of left guessing.
   */
  async autofillTab(tabId: number, itemId: string): Promise<Reply> {
    this.deps.session.unlocked();
    if (!this.deps.index.get(itemId) || !Number.isInteger(tabId) || tabId < 0) return fail("forbidden");
    const token = crypto.randomUUID();
    this.tokens.set(token, { itemId, tabId, frameId: 0, intent: "login", expires: this.now() + FILL_TOKEN_LIFETIME_MS });
    const send = async () => ((await this.deps.deliver?.(tabId, 0, { type: "fill", itemId, token, intent: "login" })) ?? true);
    if ((await send()) || ((await this.deps.inject?.(tabId)) && (await send()))) return done(null);
    this.tokens.delete(token);
    return fail("no_content_script");
  }

  /** The keyboard shortcut and the context menu: fill the login for the page if there is exactly one. */
  async autofillBest(tabId: number, pageUrl: string): Promise<"filled" | "choose" | "none" | "locked" | "unreachable"> {
    if (this.deps.session.status().state !== "unlocked") return "locked";
    const mode = (await getSettings()).matchMode;
    const logins = this.deps.items.list().filter((entry) => entry.item_type === "login" && anyUrlMatches(entry.urls, pageUrl, mode));
    if (logins.length === 0) return "none";
    if (logins.length > 1) return "choose";
    const reply = await this.autofillTab(tabId, logins[0]!.id);
    return reply.ok ? "filled" : "unreachable";
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
