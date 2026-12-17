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
import type { IndexEntry, VaultIndex } from "./index";
import type { ItemsService } from "./items";
import { anyUrlMatches } from "./match";
import { CONTENT_TYPES, EXTENSION_TYPES, type ContentMessage, type ExtensionMessage, type Reply } from "./messages";
import { SessionError, type VaultSession } from "./session";
import { getSettings, updateSettings } from "./settings";
import type { SyncEngine } from "./sync";

type Sender = Pick<Browser.runtime.MessageSender, "id" | "url" | "tab" | "frameId">;

export const FILL_TOKEN_LIFETIME_MS = 15_000;

type FillToken = { itemId: string; tabId: number; frameId: number; expires: number };

export type PendingCapture = { origin: string; username: string; password: string; at: number };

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
  now?: () => number;
};

const fail = (error: string): Reply => ({ ok: false, error });
const done = <T>(data: T): Reply<T> => ({ ok: true, data });

export class Router {
  private tokens = new Map<string, FillToken>();
  /** The last submitted login per tab, waiting for the person to decide to save it. */
  readonly captures = new Map<number, PendingCapture>();

  constructor(private readonly deps: Deps) {}

  /** The one function registered with `runtime.onMessage`. Resolves to the reply. */
  async handle(message: unknown, sender: Sender): Promise<Reply> {
    const type = (message as { type?: unknown } | null)?.type;
    if (typeof type !== "string") return fail("bad_message");

    if (this.isExtensionPage(sender)) {
      if (!EXTENSION_TYPES.has(type)) return fail("bad_message");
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

  /** A frame of a web page, as reported by the browser. */
  private isContentFrame(sender: Sender): boolean {
    if (sender.id !== this.deps.runtimeId || !sender.tab?.id || sender.tab.id < 0 || !sender.url) return false;
    return /^https?:\/\//.test(sender.url) && !sender.url.startsWith(this.deps.extensionBase);
  }

  // --- our own pages ---------------------------------------------------------------

  private async extension(message: ExtensionMessage, sender: Sender): Promise<Reply> {
    const { session, items, sync, index } = this.deps;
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
        case "sync_now":
          return done(await sync.syncNow());
        case "sync_status":
          return done(await sync.status());
        case "get_settings":
          return done(await getSettings());
        case "set_settings":
          return done(await updateSettings(message.settings));
        case "mint_fill_token":
          return this.mint(message, sender, index.get(message.itemId));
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

  /** Called by our inline menu iframe after the person clicked an entry in it. */
  private mint(message: Extract<ExtensionMessage, { type: "mint_fill_token" }>, sender: Sender, entry: IndexEntry | undefined): Reply {
    this.deps.session.unlocked();
    const tabId = sender.tab?.id;
    // Only an iframe that lives inside a web page can vouch for a click in that page.
    if (!entry || tabId === undefined || tabId < 0) return fail("forbidden");
    const token = crypto.randomUUID();
    this.tokens.set(token, { itemId: message.itemId, tabId, frameId: message.frameId, expires: this.now() + FILL_TOKEN_LIFETIME_MS });
    return done({ token });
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
          if (status.state !== "unlocked") return done({ state: status.state, matches: 0 });
          const mode = (await getSettings()).matchMode;
          const matches = this.deps.items.list().filter((entry) => entry.item_type === "login" && anyUrlMatches(entry.urls, pageUrl, mode));
          return done({ state: "unlocked", matches: matches.length });
        }
        case "fill_request":
          return await this.fill(message, tabId, sender.frameId ?? 0, pageUrl);
        case "capture_submit": {
          if (typeof message.username !== "string" || typeof message.password !== "string") return fail("bad_message");
          this.captures.set(tabId, {
            origin: new URL(pageUrl).origin, // never taken from the message
            username: message.username.slice(0, 512),
            password: message.password.slice(0, 1024),
            at: this.now(),
          });
          return done(null);
        }
        case "open_popup":
          await this.deps.openPopup?.();
          return done(null);
      }
    } catch (error) {
      return fail(error instanceof SessionError ? error.code : error instanceof Error ? error.name : "error");
    }
  }

  /** A password leaves the background only for a token the person's click created. */
  private async fill(message: Extract<ContentMessage, { type: "fill_request" }>, tabId: number, frameId: number, pageUrl: string): Promise<Reply> {
    const grant = this.tokens.get(message.token);
    this.tokens.delete(message.token); // one use, success or not
    if (!grant || grant.expires < this.now()) return fail("forbidden");
    if (grant.tabId !== tabId || grant.frameId !== frameId || grant.itemId !== message.itemId) return fail("forbidden");

    this.deps.session.unlocked();
    const item = await this.deps.items.view(grant.itemId);
    const urls = Array.isArray(item.urls) ? (item.urls as string[]) : [];
    const mode = (await getSettings()).matchMode;
    // The page asking must be the page this login belongs to.
    if (item.type !== "login" || !anyUrlMatches(urls, pageUrl, mode)) return fail("forbidden");
    return done({ username: String(item.username ?? ""), password: String(item.password ?? "") });
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
