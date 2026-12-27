import { describe, expect, it, vi } from "vitest";

import type { ItemIndexEntry } from "../../lib/ipc";
import { rowActions } from "./rowActions";

const item = (over: Partial<ItemIndexEntry>): ItemIndexEntry => ({
  id: "1",
  item_type: "login",
  name: "GitHub",
  username: "me",
  updated_at: "2026-01-01T00:00:00Z",
  ...over,
});

const labels = (entry: ItemIndexEntry, onlyOne = false) =>
  rowActions(entry, { copy: vi.fn(), connect: vi.fn() }, onlyOne).map((action) => action.label);

describe("rowActions", () => {
  it("offers only what a login has: a username, a one-time code", () => {
    expect(labels(item({ has_totp: true }))).toEqual([
      "Copy username of GitHub",
      "Copy password of GitHub",
      "Copy one-time code of GitHub",
    ]);
    expect(labels(item({ username: null }))).toEqual(["Copy password of GitHub"]);
  });

  it("keeps the password where there is room for one", () => {
    expect(labels(item({ has_totp: true }), true)).toEqual(["Copy password of GitHub"]);
  });

  it("copies what each other kind is used for, and connects to a host", () => {
    const copy = vi.fn();
    const connect = vi.fn();
    for (const item_type of ["card", "note", "ssh_key", "ssh_host"] as const) {
      const actions = rowActions(item({ id: item_type, item_type }), { copy, connect });
      expect(actions).toHaveLength(1);
      actions[0].run();
    }
    expect(copy.mock.calls).toEqual([
      ["card", "number"],
      ["note", "content"],
      ["ssh_key", "public_key"],
    ]);
    expect(connect).toHaveBeenCalledWith("ssh_host");
  });

  it("has nothing for a host where there is no terminal", () => {
    expect(rowActions(item({ item_type: "ssh_host" }), { copy: vi.fn() })).toEqual([]);
  });
});
