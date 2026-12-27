import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Menu, type MenuOption } from "./Menu";

function setup(options?: MenuOption[]) {
  const onEdit = vi.fn();
  const onTrash = vi.fn();
  render(
    <>
      <Menu
        className="icon-btn"
        label="More actions"
        options={options ?? [
          { key: "edit", label: "Edit", onSelect: onEdit },
          { key: "trash", label: "Move to trash", icon: "trash", danger: true, onSelect: onTrash },
        ]}
      >
        …
      </Menu>
      <button>Elsewhere</button>
    </>,
  );
  const trigger = screen.getByRole("button", { name: "More actions" });
  return { trigger, onEdit, onTrash };
}

const key = (name: string) => fireEvent.keyDown(document.activeElement!, { key: name });

describe("Menu", () => {
  it("opens on its first option and says that it is open", () => {
    const { trigger } = setup();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
  });

  it("moves with the arrow keys, around the ends", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    key("ArrowDown");
    expect(screen.getByRole("menuitem", { name: "Move to trash" })).toHaveFocus();
    key("ArrowDown");
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
    key("ArrowUp");
    expect(screen.getByRole("menuitem", { name: "Move to trash" })).toHaveFocus();
    key("Home");
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
    key("End");
    expect(screen.getByRole("menuitem", { name: "Move to trash" })).toHaveFocus();
  });

  it("runs the chosen option, closes, and gives the focus back", () => {
    const { trigger, onTrash, onEdit } = setup();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    expect(onTrash).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes on Escape without the key reaching anything behind it", () => {
    const behind = vi.fn();
    document.addEventListener("keydown", behind);
    const { trigger } = setup();
    fireEvent.click(trigger);
    key("Escape");
    document.removeEventListener("keydown", behind);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(behind).not.toHaveBeenCalled();
  });

  it("closes when something else is pressed", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("starts on the choice that is ticked", () => {
    const { trigger } = setup([
      { key: "a", label: "Last edited", checked: false, onSelect: () => {} },
      { key: "b", label: "Name", checked: true, onSelect: () => {} },
    ]);
    fireEvent.click(trigger);
    const chosen = screen.getByRole("menuitemradio", { name: "Name" });
    expect(chosen).toHaveAttribute("aria-checked", "true");
    expect(chosen).toHaveFocus();
  });
});
