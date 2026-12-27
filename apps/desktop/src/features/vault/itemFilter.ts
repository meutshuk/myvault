import type { IconName } from "../../components/Icon";
import type { FolderEntry, ItemIndexEntry } from "../../lib/ipc";
import { KIND_ORDER, KINDS } from "../../lib/kinds";

/** A section of the vault: everything, favourites, or one kind of item. */
export type Filter = "all" | "favorites" | "login" | "card" | "note" | "ssh_host" | "ssh_key";

export const SECTIONS: { key: Filter; label: string; icon: IconName }[] = [
  { key: "all", label: "All items", icon: "all" },
  { key: "favorites", label: "Favorites", icon: "star" },
  ...KIND_ORDER.map((type) => ({ key: type, label: KINDS[type].many, icon: KINDS[type].icon })),
];

export type SortOrder = "updated" | "name" | "created";

export const SORT_LABELS: Record<SortOrder, string> = {
  updated: "Last edited",
  name: "Name",
  created: "Newest first",
};

export type ItemView = {
  filter: Filter;
  /** A folder shown in place of a section, or null. */
  folderId: string | null;
  query: string;
};

/** The name of what the list is showing: a folder's name, or the section's. */
export function viewHeading(view: ItemView, folders: FolderEntry[]): string {
  const folder = folders.find((entry) => entry.id === view.folderId);
  return folder?.name ?? SECTIONS.find((section) => section.key === view.filter)!.label;
}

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

const byName = (a: ItemIndexEntry, b: ItemIndexEntry) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });

const COMPARE: Record<SortOrder, (a: ItemIndexEntry, b: ItemIndexEntry) => number> = {
  updated: (a, b) => b.updated_at.localeCompare(a.updated_at) || byName(a, b),
  name: byName,
  created: (a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "") || byName(a, b),
};

/**
 * The items to show: those in the folder (or section) that match the search, in the chosen
 * order. Search looks at names, usernames, websites and subtitles (hosts, card digits).
 */
export function filterItems(items: ItemIndexEntry[], view: ItemView, sort: SortOrder = "updated"): ItemIndexEntry[] {
  const needle = view.query.trim().toLowerCase();
  return items
    .filter((item) => {
      if (view.folderId) return item.folder_id === view.folderId;
      if (view.filter === "all") return true;
      return view.filter === "favorites" ? item.favorite === true : item.item_type === view.filter;
    })
    .filter(
      (item) =>
        !needle ||
        [item.name, item.username, item.subtitle, ...(item.urls ?? [])].some((text) =>
          text?.toLowerCase().includes(needle),
        ),
    )
    .sort(COMPARE[sort]);
}

const RECENT_COUNT = 5;

/** What Home shows: every favourite by name, and the newest edits among the rest. */
export function homeItems(items: ItemIndexEntry[]) {
  return {
    favorites: items.filter((item) => item.favorite).sort(COMPARE.name),
    recent: items
      .filter((item) => !item.favorite)
      .sort(COMPARE.updated)
      .slice(0, RECENT_COUNT),
  };
}
