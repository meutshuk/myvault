import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { DeleteAccountConfirm } from "./DeleteAccountConfirm";

beforeEach(() => resetFakeApi());

function open() {
  const onDeleted = vi.fn();
  const onCancel = vi.fn();
  render(<DeleteAccountConfirm email="user@example.com" onDeleted={onDeleted} onCancel={onCancel} />);
  return { onDeleted, onCancel };
}

const field = () => screen.getByLabelText("Master password");
const button = () => screen.getByRole("button", { name: "Delete account" });

describe("DeleteAccountConfirm", () => {
  it("needs the master password before it can be pressed", async () => {
    fakeApi.accountDelete.mockResolvedValue(undefined);
    const { onDeleted } = open();
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Delete user@example.com for good?");
    expect(button()).toBeDisabled();

    fireEvent.change(field(), { target: { value: "correct horse" } });
    fireEvent.click(button());

    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(fakeApi.accountDelete).toHaveBeenCalledWith("correct horse");
  });

  it.each([
    ["invalid master password", "That isn’t your master password."],
    ["could not reach the sync server", "nothing was deleted. Try again when you’re online."],
    ["this sync server cannot delete accounts yet", "This server can’t delete accounts yet"],
  ])("explains %s, clears the password and stays open", async (reason, shown) => {
    fakeApi.accountDelete.mockRejectedValue(reason);
    const { onDeleted } = open();
    fireEvent.change(field(), { target: { value: "guess" } });
    fireEvent.click(button());

    expect(await screen.findByText(new RegExp(shown.replace(/[.?]/g, "\\$&")))).toBeInTheDocument();
    expect(field()).toHaveValue("");
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("cancels without calling anything", () => {
    const { onCancel } = open();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
    expect(fakeApi.accountDelete).not.toHaveBeenCalled();
  });
});
