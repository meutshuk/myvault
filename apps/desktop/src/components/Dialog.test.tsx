import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { Dialog } from "./Dialog";

function setup(props: Partial<Parameters<typeof Dialog>[0]> = {}) {
  const onEscape = vi.fn();
  const view = render(
    <Dialog labelledBy="d-title" onEscape={onEscape} {...props}>
      <h2 id="d-title">Forget this key?</h2>
      <button type="button">First</button>
      <button type="button">Last</button>
    </Dialog>,
  );
  return { onEscape, ...view, dialog: screen.getByRole(props.role ?? "dialog") };
}

describe("Dialog", () => {
  it("is a modal named by its title", () => {
    const { dialog } = setup();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName("Forget this key?");
    expect(dialog).toHaveClass("dialog-neutral");
  });

  it("can be an alertdialog with the danger tone, described by a line of text", () => {
    const { dialog } = setup({ role: "alertdialog", tone: "danger", describedBy: "d-why" });
    expect(dialog).toHaveClass("dialog-danger");
    expect(dialog).toHaveAttribute("aria-describedby", "d-why");
  });

  it("takes focus itself when nothing else is asked for", () => {
    const { dialog } = setup();
    expect(dialog).toHaveFocus();
  });

  it("puts focus on the element it is told to, such as the safe choice", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <Dialog labelledBy="t" onEscape={() => {}} initialFocus={ref}>
        <h2 id="t">Title</h2>
        <button type="button">Danger</button>
        <button type="button" ref={ref}>
          Keep it
        </button>
      </Dialog>,
    );
    expect(screen.getByRole("button", { name: "Keep it" })).toHaveFocus();
  });

  it("calls onEscape on Escape and keeps the key from reaching anything behind it", () => {
    const behind = vi.fn();
    const { onEscape, dialog } = setup();
    document.addEventListener("keydown", behind);
    fireEvent.keyDown(dialog, { key: "Escape" });
    document.removeEventListener("keydown", behind);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(behind).not.toHaveBeenCalled();
  });

  it("wraps Tab from the last control to the first", () => {
    setup();
    const last = screen.getByRole("button", { name: "Last" });
    last.focus();
    const notPrevented = fireEvent.keyDown(last, { key: "Tab" });
    expect(notPrevented).toBe(false);
    expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
  });

  it("wraps Shift+Tab from the first control, or the dialog itself, to the last", () => {
    const { dialog } = setup();
    const first = screen.getByRole("button", { name: "First" });
    first.focus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "Last" })).toHaveFocus();

    dialog.focus();
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "Last" })).toHaveFocus();
  });

  it("lets Tab move normally between controls in the middle", () => {
    setup();
    const first = screen.getByRole("button", { name: "First" });
    first.focus();
    expect(fireEvent.keyDown(first, { key: "Tab" })).toBe(true);
  });

  it("holds focus when there is nothing to move to", () => {
    render(
      <Dialog labelledBy="t" onEscape={() => {}}>
        <h2 id="t">Just words</h2>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(fireEvent.keyDown(dialog, { key: "Tab" })).toBe(false);
  });

  it("gives focus back to what had it before, when it closes", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { unmount } = setup();
    expect(opener).not.toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });
});
