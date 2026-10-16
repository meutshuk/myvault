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
    fireEvent.change(screen.getByLabelText(/search items/i), { target: { value: "git" } });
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

  it("shows nothing when the filtered list is empty", () => {
    renderList({ items: [] });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders ssh badges, icons, and subtitles for ssh items", () => {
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
    expect(screen.getByText("Production Server")).toBeInTheDocument();
    expect(screen.getByText("HOST")).toBeInTheDocument();
    expect(screen.getByText("ubuntu@10.0.0.1:2222")).toBeInTheDocument();

    expect(screen.getByText("Deploy Key")).toBeInTheDocument();
    expect(screen.getByText("KEY")).toBeInTheDocument();
    expect(screen.getByText("ed25519 key")).toBeInTheDocument();
  });

  it("renders segmented control when filter is ssh and reports subfilter changes", () => {
    const onSshSubFilter = vi.fn();
    renderList({
      filter: "ssh",
      sshSubFilter: "all",
      onSshSubFilter,
      sshCounts: { all: 5, hosts: 3, keys: 2 },
    });

    expect(screen.getByRole("group", { name: /ssh filter/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /all ssh \(5\)/i })).toHaveClass("is-active");

    fireEvent.click(screen.getByRole("button", { name: /servers \(3\)/i }));
    expect(onSshSubFilter).toHaveBeenCalledWith("host");

    fireEvent.click(screen.getByRole("button", { name: /keys \(2\)/i }));
    expect(onSshSubFilter).toHaveBeenCalledWith("key");
  });
});
