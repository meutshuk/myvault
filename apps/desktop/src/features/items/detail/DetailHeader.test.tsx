import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ItemPayload } from "../../../lib/ipc";
import { DetailHeader } from "./DetailHeader";

const NOTE: ItemPayload = { type: "note", name: "Recovery codes", content: "8492-1104" };

function setup(props: Partial<Parameters<typeof DetailHeader>[0]> = {}) {
  const handlers = { onToggleFavorite: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() };
  render(<DetailHeader item={NOTE} kind="Secure note" folderName={null} {...handlers} {...props} />);
  return handlers;
}

describe("DetailHeader picture", () => {
  it("shows the site's own picture next to the title when the login has one", () => {
    const login: ItemPayload = { type: "login", name: "GitHub", username: "a", password: "b", urls: [], notes: "", icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" };
    setup({ item: login, kind: "Login" });
    const picture = document.querySelector(".detail-identity img")!;
    expect(picture).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");
  });

  it("keeps the type icon for an item without one", () => {
    setup();
    expect(document.querySelector(".detail-identity img")).toBeNull();
    expect(document.querySelector(".detail-identity svg")).not.toBeNull();
  });
});

describe("DetailHeader", () => {
  it("shows the kind and the title", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Recovery codes" })).toBeInTheDocument();
    expect(screen.getByText("Secure note")).toHaveClass("detail-kind");
  });

  it("shows the folder as a pill in the same row as the kind", () => {
    setup({ folderName: "Work" });
    const pill = screen.getByTitle("Folder: Work");
    expect(pill).toHaveClass("tag", "detail-folder");
    expect(pill.previousElementSibling).toHaveTextContent("Secure note");
  });

  it("shows no pill for an item outside every folder", () => {
    setup();
    expect(screen.queryByTitle(/^Folder:/)).not.toBeInTheDocument();
  });

  it("reflects whether the item is a favourite, and toggles it", () => {
    const { onToggleFavorite } = setup({ item: { ...NOTE, favorite: true } });
    const star = screen.getByRole("button", { name: "Remove from favorites" });
    expect(star).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(star);
    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
  });

  it("names the delete button after the kind of item", () => {
    const { onDelete, onEdit } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Delete secure note…" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});

describe("DetailHeader without editing", () => {
  it("hides the Edit button when no handler is given", () => {
    setup({ onEdit: undefined });
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /delete secure note/i })).toBeInTheDocument();
  });
});
