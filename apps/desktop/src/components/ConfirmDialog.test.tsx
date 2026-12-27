import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "./ConfirmDialog";

function setup(run = vi.fn().mockResolvedValue(undefined)) {
  const onClose = vi.fn();
  render(
    <ConfirmDialog title="Empty the trash?" text="3 items are removed." action="Empty trash" run={run} onClose={onClose} />,
  );
  return { run, onClose };
}

describe("ConfirmDialog", () => {
  it("asks, and starts on the safe choice", () => {
    setup();
    expect(screen.getByRole("alertdialog", { name: "Empty the trash?" })).toHaveAccessibleDescription(
      "3 items are removed.",
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("does it once and closes", async () => {
    const { run, onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(screen.getByRole("button", { name: "Empty trash" })).toBeDisabled();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does nothing when cancelled", () => {
    const { run, onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });

  it("stays open and says why when it fails", async () => {
    const { onClose } = setup(vi.fn().mockRejectedValue("vault is locked"));
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("vault is locked");
    expect(screen.getByRole("button", { name: "Empty trash" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
