// Every message the background accepts, by who may send it. The router checks the sender
// of each one; nothing a web page can reach is in `ExtensionMessage`.
import type { Settings } from "./settings";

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
  | { type: "generate_password"; options: PasswordOptions }
  | { type: "password_strength"; password: string }
  | { type: "check_totp"; secret: string }
  | { type: "sync_now" }
  | { type: "sync_status" }
  | { type: "get_settings" }
  | { type: "set_settings"; settings: Partial<Settings> }
  // An inline menu (our iframe in a page) vouches for one click by the person. The content
  // script of that same frame can then ask for exactly that item, once, within seconds.
  | { type: "mint_fill_token"; itemId: string; frameId: number };

/** Messages from content scripts, which run inside web pages and are not trusted. */
export type ContentMessage =
  | { type: "frame_context" }
  | { type: "fill_request"; itemId: string; token: string }
  | { type: "capture_submit"; username: string; password: string }
  | { type: "open_popup" };

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export const EXTENSION_TYPES: ReadonlySet<string> = new Set<ExtensionMessage["type"]>([
  "status", "sign_in", "unlock", "lock", "sign_out", "list", "matches", "view", "totp",
  "create", "update", "remove", "generate_password", "password_strength", "check_totp", "sync_now", "sync_status", "get_settings", "set_settings",
  "mint_fill_token",
]);

export const CONTENT_TYPES: ReadonlySet<string> = new Set<ContentMessage["type"]>([
  "frame_context", "fill_request", "capture_submit", "open_popup",
]);
