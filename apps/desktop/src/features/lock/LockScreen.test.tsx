import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi, onVaultLocked: vi.fn().mockResolvedValue(() => {}) };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { LockScreen } from "./LockScreen";

beforeEach(() => resetFakeApi());

describe("LockScreen", () => {
  it("asks for the master password", () => {
    render(<LockScreen onUnlocked={() => {}} />);
    expect(screen.getByLabelText(/^master password$/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^unlock$/i })).toBeInTheDocument();
  });

  it("shows passkey and recovery key unlock as coming soon", () => {
    render(<LockScreen onUnlocked={() => {}} />);
    expect(screen.getByRole("button", { name: /unlock with passkey, coming soon/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /use recovery key/i })).toBeDisabled();
  });

  it("unlocks with the master password", async () => {
    fakeApi.vaultUnlock.mockResolvedValue(undefined);
    const onUnlocked = vi.fn();
    render(<LockScreen onUnlocked={onUnlocked} />);

    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "correct horse" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^unlock$/i }));

    await vi.waitFor(() => expect(fakeApi.vaultUnlock).toHaveBeenCalledWith("correct horse"));
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalled());
  });

  it("shows the error and stays locked when the password is wrong", async () => {
    fakeApi.vaultUnlock.mockRejectedValue("invalid master password");
    const onUnlocked = vi.fn();
    render(<LockScreen onUnlocked={onUnlocked} />);

    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^unlock$/i }));

    expect(await screen.findByText(/invalid master password/i)).toBeInTheDocument();
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it("shows which account the vault belongs to", async () => {
    fakeApi.syncStatus.mockResolvedValue({
      configured: true,
      server_url: "https://vault.example.com",
      email: "user@example.com",
      device_id: "d1",
      pending_changes: 0,
      pending_uploads: 0,
    });
    render(<LockScreen onUnlocked={() => {}} />);
    expect(await screen.findByText("user@example.com on vault.example.com")).toBeInTheDocument();
  });

  it("says when the vault locked itself", () => {
    render(<LockScreen onUnlocked={() => {}} lockReason="idle" autoLockSecs={300} />);
    expect(screen.getByText(/locked after 5 minutes idle/i)).toBeInTheDocument();
  });

  it("can show the password and warns about Caps Lock", () => {
    render(<LockScreen onUnlocked={() => {}} />);
    const input = screen.getByLabelText(/^master password$/i);
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: /show master password/i }));
    expect(input).toHaveAttribute("type", "text");

    const capsOn = new KeyboardEvent("keydown", { key: "A", bubbles: true });
    Object.defineProperty(capsOn, "getModifierState", { value: (key: string) => key === "CapsLock" });
    act(() => {
      input.dispatchEvent(capsOn);
    });
    expect(screen.getByText(/caps lock is on/i)).toBeInTheDocument();
  });

  it("asks before removing a local-only vault", async () => {
    fakeApi.accountLogout.mockResolvedValue(undefined);
    render(<LockScreen onUnlocked={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /remove this vault from this device/i }));
    expect(screen.getByText(/every item in it is deleted for good/i)).toBeInTheDocument();
    expect(fakeApi.accountLogout).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /remove this vault from this device/i }));
    fireEvent.click(screen.getByRole("button", { name: /delete this vault/i }));
    await vi.waitFor(() => expect(fakeApi.accountLogout).toHaveBeenCalled());
  });

  it("warns about unsynced changes before signing out", async () => {
    fakeApi.syncStatus.mockResolvedValue({
      configured: true,
      server_url: "https://vault.example.com",
      email: "user@example.com",
      device_id: "d1",
      pending_changes: 3,
      pending_uploads: 0,
    });
    fakeApi.accountLogout.mockResolvedValue(undefined);
    render(<LockScreen onUnlocked={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: /sign out and remove this device’s copy/i }));
    expect(screen.getByText(/sign out of user@example.com on this device/i)).toBeInTheDocument();
    expect(screen.getByText(/3 changes made on this device haven’t synced yet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^cancel$/i })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: /^sign out and remove$/i }));
    await vi.waitFor(() => expect(fakeApi.accountLogout).toHaveBeenCalled());
  });
});
