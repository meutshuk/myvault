import type { IconName } from "../ui";
import type { IndexEntry } from "./ipc";

export const TYPE_ICON: Record<string, IconName> = {
  login: "login",
  card: "card",
  note: "note",
  ssh_key: "key",
  ssh_host: "terminal",
};

export const TYPE_LABEL: Record<string, string> = {
  login: "Login",
  card: "Credit card",
  note: "Secure note",
  ssh_key: "SSH key",
  ssh_host: "SSH host",
};

export function typeIcon(entry: IndexEntry): IconName {
  return TYPE_ICON[entry.item_type] ?? "note";
}

export function describeEntry(entry: IndexEntry): string {
  return entry.subtitle || entry.username || (TYPE_LABEL[entry.item_type] ?? "");
}

/** The desktop app's names. It can also sort by age, which the extension does not know. */
export type SortOrder = "updated" | "name";

export const SORT_LABELS: Record<SortOrder, string> = { updated: "Last edited", name: "Name" };

const byName = (a: IndexEntry, b: IndexEntry) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });

const COMPARE: Record<SortOrder, (a: IndexEntry, b: IndexEntry) => number> = {
  // Times come from this device and from the server, written differently, so they are read first.
  updated: (a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0) || byName(a, b),
  name: byName,
};

/** The items in the folder that match the search, in the chosen order. Folders are filters, not rows. */
export function visibleItems(items: IndexEntry[], query: string, folderId: string | null, sort: SortOrder): IndexEntry[] {
  const needle = query.trim().toLowerCase();
  return items
    .filter((entry) => entry.item_type !== "folder")
    .filter((entry) => folderId === null || entry.folder_id === folderId)
    .filter(
      (entry) =>
        needle === "" ||
        [entry.name, entry.subtitle ?? "", entry.username ?? "", ...entry.urls].some((text) => text.toLowerCase().includes(needle)),
    )
    .sort(COMPARE[sort]);
}

export function foldersOf(items: IndexEntry[]): IndexEntry[] {
  return items.filter((entry) => entry.item_type === "folder").sort(byName);
}

export function strengthLabel(bits: number): "Weak" | "Fair" | "Good" | "Strong" {
  if (bits < 40) return "Weak";
  if (bits < 60) return "Fair";
  if (bits < 80) return "Good";
  return "Strong";
}

/** "08 / 28", "0828" or "8/2028" become a month and a year for the core to normalize. */
export function splitExpiry(input: string): { exp_month: string; exp_year: string } {
  const parts = input.split(/[^0-9]+/).filter(Boolean);
  if (parts.length >= 2) return { exp_month: parts[0]!, exp_year: parts[1]! };
  const digits = input.replace(/\D/g, "");
  return { exp_month: digits.slice(0, 2), exp_year: digits.slice(2) };
}

/** "3 Dec 2026" */
export function formatDate(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** "web-01", "web-01 and db-primary", "web-01, db-primary and cache". */
export function joinNames(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
