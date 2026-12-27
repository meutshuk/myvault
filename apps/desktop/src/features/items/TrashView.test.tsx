import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { TrashEntry } from "../../lib/ipc";
import { TrashView } from "./TrashView";

const entry = (over: Partial<TrashEntry>): TrashEntry => ({
  id: "1",
  item_type: "login",
  name: "Old forum",
  username: "me",
  updated_at: "2026-01-01T00:00:00Z",
  trashed_at: 100,
  days_left: 12,
  ...over,
});

function setup(entries: TrashEntry[], showTitle?: boolean) {
  const handlers = { onRestore: vi.fn(), onDeleteForever: vi.fn(), onEmpty: vi.fn() };
  render(<TrashView entries={entries} showTitle={showTitle} {...handlers} />);
  return handlers;
}

describe("TrashView", () => {
  it("lists what goes first at the top, with the days it has left", () => {
    setup([entry({}), entry({ id: "2", name: "Test key", item_type: "ssh_key", username: null, days_left: 1 })]);
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Test key");
    expect(rows[0]).toHaveTextContent("1 day left");
    expect(rows[1]).toHaveTextContent("12 days left");
    expect(screen.getByText(/stay here for 30 days/i)).toBeInTheDocument();
  });

  it("restores, deletes or empties", () => {
    const old = entry({});
    const handlers = setup([old]);
    fireEvent.click(screen.getByRole("button", { name: "Restore Old forum" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Old forum forever" }));
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(handlers.onRestore).toHaveBeenCalledWith(old);
    expect(handlers.onDeleteForever).toHaveBeenCalledWith(old);
    expect(handlers.onEmpty).toHaveBeenCalledWith([old]);
  });

  it("explains itself while it is empty", () => {
    setup([]);
    expect(screen.getByRole("heading", { name: "The trash is empty" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("leaves its title out where the screen already has one", () => {
    setup([entry({})], false);
    expect(screen.queryByRole("heading", { name: "Trash" })).not.toBeInTheDocument();
  });
});
