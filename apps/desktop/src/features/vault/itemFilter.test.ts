import { describe, expect, it } from "vitest";

import type { ItemIndexEntry } from "../../lib/ipc";
import { countByFolder, countItems, filterItems } from "./itemFilter";

const entry = (over: Partial<ItemIndexEntry> & Pick<ItemIndexEntry, "id" | "name">): ItemIndexEntry => ({
  item_type: "login",
  username: null,
  subtitle: null,
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

const items: ItemIndexEntry[] = [
  entry({ id: "1", name: "AWS Root Console", username: "ops@acme.dev", favorite: true, updated_at: "2026-12-05T10:00:00Z" }),
  entry({ id: "2", name: "prod-bastion", item_type: "ssh_key", subtitle: "ssh-ed25519", favorite: true, folder_id: "f1" }),
  entry({ id: "3", name: "prod-eu-1", item_type: "ssh_host", subtitle: "deploy@10.24.8.12:2222", folder_id: "f1" }),
  entry({ id: "4", name: "Recovery codes", item_type: "note", updated_at: "2026-12-03T10:00:00Z" }),
  entry({ id: "5", name: "Corporate Visa", item_type: "card", subtitle: "•••• 4821" }),
];

const all = { filter: "all", folderId: null, query: "" } as const;

describe("countItems", () => {
  it("counts every section", () => {
    expect(countItems(items)).toEqual({ all: 5, favorites: 2, login: 1, card: 1, note: 1, ssh_host: 1, ssh_key: 1 });
  });
});

describe("countByFolder", () => {
  it("counts only items that are in a folder", () => {
    expect(countByFolder(items)).toEqual({ f1: 2 });
  });
});

describe("filterItems", () => {
  it("lists the newest edit first, then by name", () => {
    // "1" and "4" were edited last; the other three share a time and sort by name.
    expect(filterItems(items, all).map((item) => item.id)).toEqual(["1", "4", "5", "2", "3"]);
  });

  it("narrows to a kind of item", () => {
    expect(filterItems(items, { ...all, filter: "ssh_host" }).map((item) => item.id)).toEqual(["3"]);
  });

  it("narrows to favourites", () => {
    expect(filterItems(items, { ...all, filter: "favorites" }).map((item) => item.id).sort()).toEqual(["1", "2"]);
  });

  it("shows a folder in place of the section", () => {
    const shown = filterItems(items, { filter: "login", folderId: "f1", query: "" });
    expect(shown.map((item) => item.id).sort()).toEqual(["2", "3"]);
  });

  it("searches names, usernames and subtitles, ignoring case and spaces around the query", () => {
    const ids = (query: string) => filterItems(items, { ...all, query }).map((item) => item.id);
    expect(ids("  AWS ")).toEqual(["1"]);
    expect(ids("OPS@acme")).toEqual(["1"]);
    expect(ids("10.24.8")).toEqual(["3"]);
    expect(ids("nothing like this")).toEqual([]);
  });

  it("searches within the chosen section", () => {
    expect(filterItems(items, { filter: "card", folderId: null, query: "prod" })).toEqual([]);
  });
});
