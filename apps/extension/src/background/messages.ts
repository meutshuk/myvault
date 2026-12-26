// Every message the background accepts, by who may send it. The router checks the sender
// of each one; nothing a web page can reach is in `ExtensionMessage`.
import type { Settings } from "./settings";

export type MenuKind = "login" | "otp" | "card";

/** What a page says about itself, as short text. A page wrote it, so it is never trusted for
 *  anything but picking a name to show. */
export type SiteHints = { site_name?: string; title?: string };

export type PasswordOptions = {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  digits: boolean;
  symbols: boolean;
};

/** Messages from our own pages: the popup, settings, and our iframes inside web pages. */
export type ExtensionMessage =
  | { type: "status" }
  | { type: "sign_in"; email: string; password: string }
  | { type: "unlock"; password: string }
  | { type: "lock" }
  | { type: "sign_out" }
  | { type: "list" }
  | { type: "matches"; url: string }
  | { type: "view"; id: string }
  | { type: "totp"; id: string }
  | { type: "create"; fields: Record<string, unknown> }
  | { type: "update"; id: string; edit: Record<string, unknown> }
  | { type: "remove"; id: string }
  | { type: "trash_list" }
  | { type: "trash"; id: string }
  | { type: "restore"; id: string }
  | { type: "remove_forever"; id: string }
  | { type: "trash_empty" }
  | { type: "used_by"; id: string }
  | { type: "old_password"; id: string; changedAt: number }
  | { type: "old_passwords_clear"; id: string }
  | { type: "generate_password"; options: PasswordOptions }
  | { type: "password_strength"; password: string }
  | { type: "check_totp"; secret: string }
  | { type: "sync_now" }
  | { type: "sync_status" }
  | { type: "get_settings" }
  | { type: "set_settings"; settings: Partial<Settings> }
  // From our inline menu iframe, which is inside a web page. The page it serves is the one
  // whose content script opened it (the background remembers that), never one it names.
  | { type: "menu_state" }
  | { type: "menu_pick"; itemId: string }
  | { type: "menu_size"; height: number }
  | { type: "menu_close" }
  // From our save bar iframe (top frame of a page, shown after a sign-in was submitted).
  | { type: "bar_state" }
  | { type: "bar_save" }
  | { type: "bar_never" }
  | { type: "bar_dismiss" }
  // From the popup: fill the open tab with this login.
  | { type: "autofill_tab"; itemId: string; tabId: number };

/** Messages from content scripts, which run inside web pages and are not trusted. */
export type ContentMessage =
  | { type: "frame_context" }
  | { type: "open_menu"; kind: MenuKind; rect: { x: number; y: number; width: number; height: number } }
  | { type: "fill_request"; itemId: string; token: string }
  | { type: "capture_submit"; username: string; password: string; changing: boolean; hints?: SiteHints; icon?: string }
  // The person clicked the generate icon in a sign-up form. The background makes the password,
  // saves it as a login and answers with a one-use token for `fill_request`; the reply holds no secret.
  | { type: "generate_for_field"; username: string; hints?: SiteHints; icon?: string }
  | { type: "open_bar" }
  | { type: "open_popup" };

/** Asked of a page's content script by one of our own pages (the popup), and answered with `SiteHints`. */
export type SiteHintsRequest = { type: "site_hints" };

/** What the background pushes into a page frame. Only that frame's content script reads it. */
export type PushedMessage =
  | { type: "resize_menu"; height: number }
  | { type: "hide_menu" }
  | { type: "hide_bar" }
  | { type: "fill"; itemId: string; token: string; intent: MenuKind };

export type BarState =
  | { mode: "save"; host: string; username: string; icon?: string }
  | { mode: "update"; host: string; username: string; name: string; icon?: string }
  | { mode: "locked"; host: string; username: string; icon?: string };

/** What the page is told after a password was generated for it. Never the password itself. */
export type GeneratedPassword = { token: string; itemId: string; saved: "created" | "updated" | "failed"; name: string };

export type FillData =
  | { kind: "login"; username: string; password: string }
  | { kind: "generated"; password: string }
  | { kind: "otp"; code: string }
  | { kind: "card"; cardholder_name: string; number: string; exp_month: string; exp_year: string; code: string };

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export const EXTENSION_TYPES: ReadonlySet<string> = new Set<ExtensionMessage["type"]>([
  "status", "sign_in", "unlock", "lock", "sign_out", "list", "matches", "view", "totp",
  "create", "update", "remove", "trash_list", "trash", "restore", "remove_forever", "trash_empty", "used_by",
  "old_password", "old_passwords_clear", "generate_password", "password_strength", "check_totp", "sync_now", "sync_status", "get_settings", "set_settings",
  "menu_state", "menu_pick", "menu_size", "menu_close", "bar_state", "bar_save", "bar_never", "bar_dismiss", "autofill_tab",
]);

export const CONTENT_TYPES: ReadonlySet<string> = new Set<ContentMessage["type"]>([
  "frame_context", "open_menu", "fill_request", "capture_submit", "generate_for_field", "open_bar", "open_popup",
]);
