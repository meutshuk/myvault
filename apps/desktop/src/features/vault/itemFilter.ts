import type { ItemIndexEntry } from "../../lib/ipc";

/** A section of the vault: everything, favourites, or one kind of item. */
export type Filter = "all" | "favorites" | "login" | "card" | "note" | "ssh_host" | "ssh_key";

export type ItemView = {
  filter: Filter;
  /** A folder shown in place of a section, or null. */
  folderId: string | null;
  query: string;
};

/** How many items each section holds. */
export function countItems(items: ItemIndexEntry[]): Record<Filter, number> {
  const byType = (type: string) => items.filter((item) => item.item_type === type).length;
  return {
    all: items.length,
    favorites: items.filter((item) => item.favorite).length,
    login: byType("login"),
    card: byType("card"),
    note: byType("note"),
    ssh_host: byType("ssh_host"),
    ssh_key: byType("ssh_key"),
  };
}

/** How many items are in each folder, by folder id. */
export function countByFolder(items: ItemIndexEntry[]): Record<string, number> {
  const byFolder: Record<string, number> = {};
  for (const item of items) {
    if (item.folder_id) byFolder[item.folder_id] = (byFolder[item.folder_id] ?? 0) + 1;
  }
  return byFolder;
}

/**
 * The items to show: those in the folder (or section), matching the search, newest edit first.
 * Search looks at names, usernames and subtitles (websites, hostnames).
 */
export function filterItems(items: ItemIndexEntry[], view: ItemView): ItemIndexEntry[] {
  const needle = view.query.trim().toLowerCase();
  return items
    .filter((item) => {
      if (view.folderId) return item.folder_id === view.folderId;
      if (view.filter === "all") return true;
      return view.filter === "favorites" ? item.favorite === true : item.item_type === view.filter;
    })
    .filter((item) => {
      if (!needle) return true;
      return (
        item.name.toLowerCase().includes(needle) ||
        (item.username?.toLowerCase().includes(needle) ?? false) ||
        (item.subtitle?.toLowerCase().includes(needle) ?? false)
      );
    })
    .sort(
      (a, b) =>
        b.updated_at.localeCompare(a.updated_at) ||
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );
}
