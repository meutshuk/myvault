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

  it("offers the master password and nothing marked as coming soon", () => {
    render(<LockScreen onUnlocked={() => {}} />);
    expect(screen.queryByRole("button", { name: /passkey|touch id|coming soon/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/^soon$/i)).not.toBeInTheDocument();
  });

  it("offers the last-resort reset as a quiet link, which opens the recovery flow", () => {
    render(<LockScreen onUnlocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /forgot master password/i }));

    expect(screen.getByRole("heading", { name: /reset your master password/i })).toBeInTheDocument();
    // The unlock form is out of the way while it runs.
    expect(screen.queryByRole("button", { name: /^unlock$/i })).not.toBeInTheDocument();
    expect(fakeApi.recoveryCheck).not.toHaveBeenCalled();
  });

  it("fills in the account's email and goes back to the unlock form when the reset is abandoned", async () => {
    fakeApi.syncStatus.mockResolvedValue({
      configured: true,
      server_url: "https://vault.example.com",
      email: "owner@example.com",
      device_id: "d",
      pending_changes: 0,
      pending_uploads: 0,
    });
    fakeApi.recoveryCancel.mockResolvedValue(undefined);
    render(<LockScreen onUnlocked={() => {}} />);
    await screen.findByText(/owner@example.com on vault.example.com/i);

    fireEvent.click(screen.getByRole("button", { name: /forgot master password/i }));
    fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
    expect(screen.getByLabelText(/account email/i)).toHaveValue("owner@example.com");

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(await screen.findByRole("button", { name: /^unlock$/i })).toBeInTheDocument();
  });

  it("opens the vault when the reset finishes", async () => {
    fakeApi.recoveryCheck.mockResolvedValue(undefined);
    fakeApi.recoveryComplete.mockResolvedValue("MV1-ZZZZ-1111-2222-3333-4444-5555-6666-7777");
    fakeApi.recoveryKitSave.mockResolvedValue(true);
    fakeApi.recoveryKeyActivate.mockResolvedValue(undefined);
    const onUnlocked = vi.fn();
    render(<LockScreen onUnlocked={onUnlocked} />);

    fireEvent.click(screen.getByRole("button", { name: /forgot master password/i }));
    fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
    fireEvent.change(screen.getByLabelText(/account email/i), { target: { value: "owner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^recovery key$/i), {
      target: { value: "MV1-000G-40R4-0M30-E209-185G-R38E-1W81-24GK" },
    });
    fireEvent.click(screen.getByRole("button", { name: /check recovery key/i }));
    await screen.findByRole("heading", { name: /choose a new master password/i });
    fireEvent.change(screen.getByLabelText(/^new master password$/i), { target: { value: "Arctic!Slate#2026" } });
    fireEvent.change(screen.getByLabelText(/^confirm new master password$/i), {
      target: { value: "Arctic!Slate#2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: /reset master password/i }));
    await screen.findByRole("heading", { name: /save your new recovery kit/i });
    fireEvent.click(screen.getByRole("button", { name: /download recovery kit/i }));
    await screen.findByRole("status");
    fireEvent.click(screen.getByRole("checkbox", { name: /saved my recovery kit/i }));
    fireEvent.click(screen.getByRole("button", { name: /open my vault/i }));

    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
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

describe("LockScreen reasons", () => {
  it("says the vault locked because the app was out of sight", () => {
    render(<LockScreen onUnlocked={() => {}} lockReason="background" />);
    expect(screen.getByText(/locked because myvault was out of sight/i)).toBeInTheDocument();
  });

  it("says the vault locked because the screen turned off", () => {
    render(<LockScreen onUnlocked={() => {}} lockReason="screen_off" />);
    expect(screen.getByText(/locked when the screen turned off/i)).toBeInTheDocument();
  });

  it("says nothing for a manual lock", () => {
    render(<LockScreen onUnlocked={() => {}} lockReason="manual" />);
    expect(screen.queryByText(/locked (when|because)/i)).not.toBeInTheDocument();
  });
});
