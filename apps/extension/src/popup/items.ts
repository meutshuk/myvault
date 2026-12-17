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
