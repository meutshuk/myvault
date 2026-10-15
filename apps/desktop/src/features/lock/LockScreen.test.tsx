import { fireEvent, render, screen } from "@testing-library/react";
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

  it("allows logging out from the lock screen", async () => {
    fakeApi.accountLogout.mockResolvedValue(undefined);
    render(<LockScreen onUnlocked={() => {}} />);

    const logoutBtn = screen.getByRole("button", { name: /log out on this device/i });
    expect(logoutBtn).toBeInTheDocument();
    fireEvent.click(logoutBtn);

    await vi.waitFor(() => expect(fakeApi.accountLogout).toHaveBeenCalled());
  });
});
