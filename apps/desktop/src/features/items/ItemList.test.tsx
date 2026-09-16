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
});
