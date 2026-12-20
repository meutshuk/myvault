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
    heading: "All items",
    query: "",
    onClearQuery: () => {},
    onSelect: () => {},
    ...overrides,
  };
  return render(<ItemList {...props} />);
}

describe("ItemList", () => {
  it("shows a card's brand and last four digits, and a plain label when there are none", () => {
    renderList({
      items: [
        { ...items[0], id: "c1", item_type: "card", name: "Travel Visa", subtitle: "Visa •••• 4242" },
        { ...items[0], id: "c2", item_type: "card", name: "Spare card", subtitle: null, username: null },
      ],
    });
    expect(screen.getByText("Visa •••• 4242")).toBeInTheDocument();
    expect(screen.getByText("Credit card")).toBeInTheDocument();
  });

  it("marks favorite rows with a star", () => {
    renderList({ items: [{ ...items[0], favorite: true }, items[1]] });
    expect(screen.getAllByRole("img", { name: "Favorite" })).toHaveLength(1);
  });

  it("shows a login's picture of its site in place of the type icon", () => {
    const { container } = renderList({ items: [{ ...items[0]!, icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" }, items[1]!] });
    const pictures = container.querySelectorAll(".row img");
    expect(pictures).toHaveLength(1);
    expect(pictures[0]).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");
    expect(screen.getByRole("button", { name: /GitHub/ }).querySelector("img")).not.toBeNull();
    expect(screen.getByRole("button", { name: /Recovery codes/ }).querySelector("img")).toBeNull();
  });

  it("renders item names and usernames", () => {
    renderList();
    expect(screen.getByText("GitHub")).toBeInTheDocument();
    expect(screen.getByText("user@example.com")).toBeInTheDocument();
    expect(screen.getByText("Recovery codes")).toBeInTheDocument();
  });

  it("names the section and counts what it shows", () => {
    renderList({ heading: "Logins" });
    expect(screen.getByText("Logins (2)")).toBeInTheDocument();
    expect(screen.getByText("Sorted by updated")).toBeInTheDocument();
  });

  it("falls back to the item type when an item has no subtitle", () => {
    renderList();
    expect(screen.getByText("Encrypted note")).toBeInTheDocument();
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
    const onClearQuery = vi.fn();
    renderList({ items: [], query: "zzz", onClearQuery, totalCount: 2 });

    expect(screen.getByText("Nothing matches “zzz”")).toBeInTheDocument();
    expect(screen.getByText("Search results")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /clear search/i }));
    expect(onClearQuery).toHaveBeenCalled();
  });

  it("says when a section is empty", () => {
    renderList({ items: [], totalCount: 0 });
    expect(screen.getByText(/nothing in this section yet/i)).toBeInTheDocument();
  });

  it("shows subtitles for SSH hosts and keys in mono without badges", () => {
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
    expect(screen.getByText("ed25519 key")).toHaveClass("mono");
    expect(screen.queryByText("HOST")).not.toBeInTheDocument();
    expect(screen.queryByText("KEY")).not.toBeInTheDocument();
  });
});
