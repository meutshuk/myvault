import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FolderManager } from "./FolderManager";

const folders = [
  { id: "f1", name: "Work" },
  { id: "f2", name: "Home" },
];

function renderManager(overrides: Partial<Parameters<typeof FolderManager>[0]> = {}) {
  const props: Parameters<typeof FolderManager>[0] = {
    folders,
    counts: { f1: 3 },
    onRename: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<FolderManager {...props} />);
  return props;
}

describe("FolderManager", () => {
  it("lists each folder with how many items it holds", () => {
    renderManager();
    expect(screen.getByRole("dialog", { name: /manage folders/i })).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText("3 items")).toBeInTheDocument();
    expect(screen.getByText("0 items")).toBeInTheDocument();
  });

  it("renames a folder", async () => {
    const props = renderManager();
    fireEvent.click(screen.getByRole("button", { name: "Rename Work" }));
    const input = screen.getByLabelText("New name for Work");
    expect(input).toHaveValue("Work");

    fireEvent.change(input, { target: { value: " Office " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(props.onRename).toHaveBeenCalledWith("f1", "Office"));
    await vi.waitFor(() => expect(screen.queryByLabelText("New name for Work")).not.toBeInTheDocument());
  });

  it("does not call rename when the name did not change", () => {
    const props = renderManager();
    fireEvent.click(screen.getByRole("button", { name: "Rename Work" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(props.onRename).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("New name for Work")).not.toBeInTheDocument();
  });

  it("undoes a rename on Escape without closing the dialog", () => {
    const props = renderManager();
    fireEvent.click(screen.getByRole("button", { name: "Rename Work" }));
    fireEvent.keyDown(screen.getByLabelText("New name for Work"), { key: "Escape" });
    expect(screen.queryByLabelText("New name for Work")).not.toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("asks before deleting and says where the items go", async () => {
    const props = renderManager();
    fireEvent.click(screen.getByRole("button", { name: "Delete Work" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/the 3 items in it move to no folder/i);
    expect(props.onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete folder" }));
    await vi.waitFor(() => expect(props.onDelete).toHaveBeenCalledWith("f1"));
  });

  it("words the warning for one item, and for an empty folder", () => {
    renderManager({ counts: { f1: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "Delete Work" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/the 1 item in it moves to no folder/i);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Delete Home" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/it’s empty/i);
  });

  it("keeps the folder when the delete is cancelled", () => {
    const props = renderManager();
    fireEvent.click(screen.getByRole("button", { name: "Delete Work" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the error when a delete fails", async () => {
    renderManager({ onDelete: vi.fn().mockRejectedValue("vault is locked") });
    fireEvent.click(screen.getByRole("button", { name: "Delete Home" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete folder" }));
    expect(await screen.findByText(/vault is locked/i)).toBeInTheDocument();
    // The folder is still there to try again.
    expect(screen.getByRole("button", { name: "Delete folder" })).toBeEnabled();
  });

  it("closes with Done and on Escape", () => {
    const props = renderManager();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });
});
