import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ItemPayload } from "../../../lib/ipc";
import { DetailHeader } from "./DetailHeader";

const NOTE: ItemPayload = { type: "note", name: "Recovery codes", content: "8492-1104" };

function setup(props: Partial<Parameters<typeof DetailHeader>[0]> = {}) {
  const handlers = { onToggleFavorite: vi.fn(), onEdit: vi.fn(), onTrash: vi.fn() };
  render(<DetailHeader item={NOTE} folderName={null} {...handlers} {...props} />);
  return handlers;
}

describe("DetailHeader picture", () => {
  it("shows the site's own picture next to the title when the login has one", () => {
    const login: ItemPayload = { type: "login", name: "GitHub", username: "a", password: "b", urls: [], notes: "", icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" };
    setup({ item: login });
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

  it("edits from its own button, and keeps the trash inside the More menu", () => {
    const { onTrash, onEdit } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledTimes(1);

    expect(screen.queryByText("Move to trash")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    expect(onTrash).toHaveBeenCalledTimes(1);
  });

  it("offers Connect only where there is something to connect to", () => {
    const onConnect = vi.fn();
    setup({ onConnect });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it("has no Back or Connect of its own on a desktop", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
  });

  it("puts Back and the actions in a bar when the item fills the screen, and the name only once", () => {
    const onBack = vi.fn();
    setup({ onBack });
    const back = screen.getByRole("button", { name: "Back" });
    expect(back.parentElement).toContainElement(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getAllByText("Recovery codes")).toHaveLength(1);
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
