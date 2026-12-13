import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { ItemIndexEntry } from "../../lib/ipc";
import { ItemList } from "./ItemList";

const items: ItemIndexEntry[] = [
  {
    id: "1",
    item_type: "login",
    name: "GitHub",
    username: "user@example.com",
    updated_at: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "2",
    item_type: "note",
    name: "Recovery codes",
    username: null,
    updated_at: "2026-01-01T00:00:00.000Z",
  },
];

function renderList(overrides: Partial<ComponentProps<typeof ItemList>> = {}) {
  const props = {
    items,
    selectedId: null,
    query: "",
    onQuery: () => {},
    onSelect: () => {},
    ...overrides,
  };
  return render(<ItemList {...props} />);
}

describe("ItemList", () => {
  it("renders item names and usernames", () => {
    renderList();
    expect(screen.getByText("GitHub")).toBeInTheDocument();
    expect(screen.getByText("user@example.com")).toBeInTheDocument();
    expect(screen.getByText("Recovery codes")).toBeInTheDocument();
  });

  it("reports search input changes", () => {
    const onQuery = vi.fn();
    renderList({ onQuery });
    fireEvent.change(screen.getByLabelText(/search the vault/i), { target: { value: "git" } });
    expect(onQuery).toHaveBeenCalledWith("git");
  });

  it("marks the selected row and reports selection", () => {
    const onSelect = vi.fn();
    renderList({ selectedId: "2", onSelect });

    expect(screen.getByRole("button", { name: /recovery codes/i })).toHaveAttribute(
      "aria-current",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: /github/i }));
    expect(onSelect).toHaveBeenCalledWith("1");
  });

  it("tells the user when a search matches nothing and clears it", () => {
    const onQuery = vi.fn();
    renderList({ items: [], query: "zzz", onQuery, totalCount: 2 });

    expect(screen.getByText("Nothing matches “zzz”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /clear search/i }));
    expect(onQuery).toHaveBeenCalledWith("");
  });

  it("clears the search with Escape", () => {
    const onQuery = vi.fn();
    renderList({ query: "git", onQuery });
    fireEvent.keyDown(screen.getByLabelText(/search the vault/i), { key: "Escape" });
    expect(onQuery).toHaveBeenCalledWith("");
  });

  it("focuses search with the command shortcut", () => {
    renderList();
    fireEvent.keyDown(window, { key: "k", metaKey: true, ctrlKey: true });
    expect(screen.getByLabelText(/search the vault/i)).toHaveFocus();
  });

  it("says when a section is empty", () => {
    renderList({ items: [], totalCount: 0 });
    expect(screen.getByText(/nothing in this section yet/i)).toBeInTheDocument();
  });

  it("offers a new item button", () => {
    const onNewItem = vi.fn();
    renderList({ onNewItem });
    fireEvent.click(screen.getByRole("button", { name: /new item/i }));
    expect(onNewItem).toHaveBeenCalled();
  });

  it("shows subtitles for servers and keys without badges", () => {
    const sshItems: ItemIndexEntry[] = [
      {
        id: "s1",
        item_type: "ssh_host",
        name: "Production Server",
        username: "ubuntu",
        subtitle: "ubuntu@10.0.0.1:2222",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "s2",
        item_type: "ssh_key",
        name: "Deploy Key",
        username: null,
        subtitle: "ed25519 key",
        updated_at: "2026-01-01T00:00:00.000Z",
      },
    ];
    renderList({ items: sshItems });
    expect(screen.getByText("ubuntu@10.0.0.1:2222")).toHaveClass("mono");
    expect(screen.getByText("ed25519 key")).toBeInTheDocument();
    expect(screen.queryByText("HOST")).not.toBeInTheDocument();
    expect(screen.queryByText("KEY")).not.toBeInTheDocument();
  });
});
