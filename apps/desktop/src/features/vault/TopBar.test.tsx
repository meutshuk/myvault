import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TopBar } from "./TopBar";

function renderBar(overrides: Partial<Parameters<typeof TopBar>[0]> = {}) {
  const props: Parameters<typeof TopBar>[0] = {
    email: "user@example.com",
    search: { query: "", onQuery: vi.fn() },
    onNewItem: vi.fn(),
    ...overrides,
  };
  render(<TopBar {...props} />);
  return props;
}

describe("TopBar", () => {
  it("shows the app, its unlocked state and the account", () => {
    renderBar();
    expect(screen.getByText("MyVault")).toBeInTheDocument();
    expect(screen.getByText("Unlocked")).toBeInTheDocument();
    expect(screen.getByText("user@example.com")).toBeInTheDocument();
  });

  it("reports search input changes", () => {
    const onQuery = vi.fn();
    renderBar({ search: { query: "", onQuery } });
    fireEvent.change(screen.getByLabelText(/search the vault/i), { target: { value: "git" } });
    expect(onQuery).toHaveBeenCalledWith("git");
  });

  it("clears the search with Escape", () => {
    const onQuery = vi.fn();
    renderBar({ search: { query: "git", onQuery } });
    fireEvent.keyDown(screen.getByLabelText(/search the vault/i), { key: "Escape" });
    expect(onQuery).toHaveBeenCalledWith("");
  });

  it("focuses search with the command shortcut", () => {
    renderBar();
    fireEvent.keyDown(window, { key: "k", metaKey: true, ctrlKey: true });
    expect(screen.getByLabelText(/search the vault/i)).toHaveFocus();
  });

  it("hides search when there is no list to search", () => {
    renderBar({ search: null });
    expect(screen.queryByLabelText(/search the vault/i)).not.toBeInTheDocument();
  });

  it("offers a new item button", () => {
    const props = renderBar();
    fireEvent.click(screen.getByRole("button", { name: /new item/i }));
    expect(props.onNewItem).toHaveBeenCalled();
  });
});
