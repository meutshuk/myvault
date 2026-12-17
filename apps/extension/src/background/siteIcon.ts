// The small picture of a site that is kept in a login. A page sent it, so the background checks it
// before it goes anywhere near the vault. The rules are the same as the core's (`valid_icon` in
// `crates/myvault-core/src/item.rs`): a small PNG as a `data:` URL and nothing else. A bad icon is
// dropped, never allowed to stop the login from being saved.

/** The most a whole `data:` URL may take. */
export const MAX_ICON_LEN = 12 * 1024;

const PREFIX = "data:image/png;base64,";
/** The first bytes of any PNG, in base64. */
const PNG_SIGNATURE = "iVBORw0KGgo";

export function isValidIcon(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_ICON_LEN || !value.startsWith(PREFIX)) return false;
  const data = value.slice(PREFIX.length);
  return data.startsWith(PNG_SIGNATURE) && /^[A-Za-z0-9+/]+={0,2}$/.test(data);
}

/** The icon if it is acceptable, else nothing. */
export function cleanIcon(value: unknown): string | undefined {
  return isValidIcon(value) ? value : undefined;
}
