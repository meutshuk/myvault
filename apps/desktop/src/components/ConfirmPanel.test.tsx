import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ConfirmPanel } from "./ConfirmPanel";

function setup(props: Partial<Parameters<typeof ConfirmPanel>[0]> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConfirmPanel
      question="Delete GitHub from all your devices?"
      confirmLabel="Delete login"
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onConfirm, onCancel };
}

describe("ConfirmPanel", () => {
  it("asks the question and offers the destructive and the safe choice", () => {
    setup();
    const panel = screen.getByRole("alertdialog", { name: "Delete GitHub from all your devices?" });
    expect(panel).toHaveClass("confirm-panel", "is-card");
    expect(screen.getByRole("button", { name: "Delete login" })).toHaveClass("btn-danger-solid");
    expect(screen.getByRole("button", { name: "Keep it" })).toBeInTheDocument();
  });

  it("confirms and cancels through the two buttons", () => {
    const { onConfirm, onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete login" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("can start on the safe choice, so Enter never deletes anything", () => {
    setup({ focusCancel: true });
    expect(screen.getByRole("button", { name: "Keep it" })).toHaveFocus();
  });

  it("does not move focus unless asked", () => {
    setup();
    expect(screen.getByRole("button", { name: "Keep it" })).not.toHaveFocus();
  });

  it("blocks a second confirm while busy and says what is happening", () => {
    const { onConfirm } = setup({ busy: true, busyLabel: "Deleting…" });
    const confirm = screen.getByRole("button", { name: "Deleting…" });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Keep it" })).toBeEnabled();
  });

  it("uses a custom cancel label, a role and an explicit accessible name", () => {
    setup({
      variant: "compact",
      role: "alert",
      cancelLabel: "Cancel",
      label: "Remove report.pdf?",
    });
    expect(screen.getByRole("alert", { name: "Remove report.pdf?" })).toHaveClass("is-compact");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("keeps the inline variant on one line, with the question as a span", () => {
    setup({ variant: "inline" });
    const question = screen.getByText("Delete GitHub from all your devices?");
    expect(question.tagName).toBe("SPAN");
    expect(screen.getByRole("alertdialog")).toHaveClass("is-inline");
  });
});
