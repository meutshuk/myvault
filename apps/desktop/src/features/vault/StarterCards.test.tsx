import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { StarterCards } from "./StarterCards";

function setup() {
  const handlers = { onChoose: vi.fn(), onMore: vi.fn() };
  render(<StarterCards {...handlers} />);
  return handlers;
}

describe("StarterCards", () => {
  it("says the vault is ready and suggests where to start", () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Your vault is ready" })).toBeInTheDocument();
    expect(screen.getByText(/start by adding a login/i)).toBeInTheDocument();
  });

  it("has one card for each common kind of item, with what it is for", () => {
    setup();
    const cards = [...document.querySelectorAll(".starter-card")];
    expect(cards.map((card) => card.querySelector(".starter-card-title")?.textContent)).toEqual([
      "Logins",
      "SSH keys",
      "SSH hosts",
      "Secure notes",
    ]);
    expect(screen.getByText(/website credentials, api tokens/i)).toBeInTheDocument();
    expect(screen.getByText(/ed25519 or ecdsa key/i)).toBeInTheDocument();
    expect(screen.getByText(/address, port and user/i)).toBeInTheDocument();
    expect(screen.getByText(/env files, recovery codes/i)).toBeInTheDocument();
  });

  it("names each card by its action and describes it with the title and text", () => {
    setup();
    const host = screen.getByRole("button", { name: "Add SSH host" });
    expect(host).toHaveAccessibleDescription(/^SSH hosts Save a server’s address, port and user/);
    for (const action of ["Add first login", "Add SSH key", "Add note"]) {
      expect(screen.getByRole("button", { name: action })).toBeInTheDocument();
    }
    // Nothing here shares a name with the sidebar's "SSH hosts" filter.
    expect(screen.queryByRole("button", { name: /^SSH hosts/ })).not.toBeInTheDocument();
  });

  it("tints each card's icon for the kind of item it adds", () => {
    setup();
    const tiles = [...document.querySelectorAll(".starter-card .glyph")].map((tile) =>
      [...tile.classList].find((name) => name.startsWith("glyph-") && name !== "glyph-large"),
    );
    expect(tiles).toEqual(["glyph-login", "glyph-ssh_key", "glyph-ssh_host", "glyph-note"]);
  });

  it("starts the kind of item that was chosen", () => {
    const { onChoose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Add first login" }));
    fireEvent.click(screen.getByRole("button", { name: "Add SSH key" }));
    fireEvent.click(screen.getByRole("button", { name: "Add SSH host" }));
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    expect(onChoose.mock.calls.map(([kind]) => kind)).toEqual(["login", "key", "host", "note"]);
  });

  it("leads to every kind of item, which includes credit cards", () => {
    const { onMore, onChoose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "See every kind of item" }));
    expect(onMore).toHaveBeenCalledTimes(1);
    expect(onChoose).not.toHaveBeenCalled();
  });
});
