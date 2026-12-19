import type { Filter, ItemView } from "../features/vault/itemFilter";
import type { FolderEntry } from "../lib/ipc";

export const SECTION_HEADINGS: Record<Filter, string> = {
  all: "All items",
  favorites: "Favorites",
  login: "Logins",
  card: "Credit cards",
  note: "Secure notes",
  ssh_host: "SSH hosts",
  ssh_key: "SSH keys",
};

/** The name of what the list is showing: a folder's name, or the section's. */
export function sectionHeading(view: ItemView, folders: FolderEntry[]): string {
  if (view.folderId) {
    const folder = folders.find((entry) => entry.id === view.folderId);
    if (folder) return folder.name;
  }
  return SECTION_HEADINGS[view.filter];
}
