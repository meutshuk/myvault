import type { IconName } from "../ui";
import type { IndexEntry } from "./ipc";

export const TYPE_ICON: Record<string, IconName> = {
  login: "login",
  card: "card",
  note: "note",
  ssh_key: "key",
  ssh_host: "lock",
};

export const TYPE_LABEL: Record<string, string> = {
  login: "Login",
  card: "Card",
  note: "Secure note",
  ssh_key: "SSH key",
  ssh_host: "SSH host",
};

export function describeEntry(entry: IndexEntry): string {
  return entry.subtitle ?? entry.username ?? TYPE_LABEL[entry.item_type] ?? "";
}

/** Favourites first, then by name. Folders are filters, not rows. */
export function visibleItems(items: IndexEntry[], query: string, folderId: string | null): IndexEntry[] {
  const needle = query.trim().toLowerCase();
  return items
    .filter((entry) => entry.item_type !== "folder")
    .filter((entry) => folderId === null || entry.folder_id === folderId)
    .filter(
      (entry) =>
        needle === "" ||
        [entry.name, entry.subtitle ?? "", entry.username ?? "", ...entry.urls].some((text) => text.toLowerCase().includes(needle)),
    )
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));
}
