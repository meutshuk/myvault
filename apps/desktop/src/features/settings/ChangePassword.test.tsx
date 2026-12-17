import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi, unconfiguredSync } from "../../test/fakeIpc";
import { ChangePassword } from "./ChangePassword";

const synced = { ...unconfiguredSync, configured: true, email: "user@example.com", server_url: "https://v.example.com" };

function fill(current: string, next: string, confirm: string) {
  fireEvent.change(screen.getByLabelText(/^current master password$/i), { target: { value: current } });
  fireEvent.change(screen.getByLabelText(/^new master password$/i), { target: { value: next } });
  fireEvent.change(screen.getByLabelText(/^confirm new master password$/i), { target: { value: confirm } });
}

const submit = () => screen.getByRole("button", { name: /change master password/i });

beforeEach(() => resetFakeApi());

describe("ChangePassword", () => {
  it("stays disabled until the form could work", () => {
    render(<ChangePassword />);
    expect(submit()).toBeDisabled();

    fill("old password 1", "short", "short");
    expect(submit()).toBeDisabled();

    fill("old password 1", "a new passphrase", "a different one");
    expect(submit()).toBeDisabled();

    fill("old password 1", "old password 1", "old password 1");
    expect(submit()).toBeDisabled();

    fill("", "a new passphrase", "a new passphrase");
    expect(submit()).toBeDisabled();

    fill("old password 1", "a new passphrase", "a new passphrase");
    expect(submit()).toBeEnabled();
  });

  it("changes the password, clears the fields and says other devices were signed out", async () => {
    fakeApi.syncStatus.mockResolvedValue(synced);
    fakeApi.accountChangePassword.mockResolvedValue(undefined);
    render(<ChangePassword />);
    await screen.findByText(/your other devices will be signed out/i);

    fill("old password 1", "a new passphrase", "a new passphrase");
    fireEvent.click(submit());

    await vi.waitFor(() =>
      expect(fakeApi.accountChangePassword).toHaveBeenCalledWith("old password 1", "a new passphrase"),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Master password changed. Your other devices were signed out.");
    expect(screen.getByLabelText(/^current master password$/i)).toHaveValue("");
    expect(screen.getByLabelText(/^new master password$/i)).toHaveValue("");
    expect(screen.getByLabelText(/^confirm new master password$/i)).toHaveValue("");
  });

  it("does not talk about other devices when there is no account", async () => {
    fakeApi.accountChangePassword.mockResolvedValue(undefined);
    render(<ChangePassword />);
    await vi.waitFor(() => expect(fakeApi.syncStatus).toHaveBeenCalled());
    expect(screen.queryByText(/other devices/i)).not.toBeInTheDocument();

    fill("old password 1", "a new passphrase", "a new passphrase");
    fireEvent.click(submit());

    expect(await screen.findByRole("status")).toHaveTextContent(/^Master password changed\.$/);
  });

  it("explains a wrong current password in plain words and keeps what was typed", async () => {
    fakeApi.accountChangePassword.mockRejectedValue("invalid master password");
    render(<ChangePassword />);

    fill("not it at all", "a new passphrase", "a new passphrase");
    fireEvent.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent("That isn’t your current master password.");
    expect(screen.getByLabelText(/^new master password$/i)).toHaveValue("a new passphrase");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows why it could not be changed, such as being offline", async () => {
    fakeApi.accountChangePassword.mockRejectedValue("could not reach the sync server");
    render(<ChangePassword />);

    fill("old password 1", "a new passphrase", "a new passphrase");
    fireEvent.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent("could not reach the sync server");
  });

  it("cannot be sent twice while it is working", async () => {
    let finish: () => void = () => {};
    fakeApi.accountChangePassword.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    render(<ChangePassword />);

    fill("old password 1", "a new passphrase", "a new passphrase");
    fireEvent.click(submit());

    expect(await screen.findByRole("button", { name: /changing…/i })).toBeDisabled();
    finish();
    await screen.findByRole("status");
    expect(fakeApi.accountChangePassword).toHaveBeenCalledTimes(1);
  });

  it("shows how strong the new password is", () => {
    render(<ChangePassword />);
    fill("old password 1", "Tr0ub4dor&3-horse-staple", "Tr0ub4dor&3-horse-staple");
    expect(screen.getByText(/strong/i)).toBeInTheDocument();
  });
});
