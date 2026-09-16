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
  it("asks for confirmation when creating a vault", () => {
    render(<LockScreen vaultExists={false} onUnlocked={() => {}} />);
    expect(screen.getByLabelText(/confirm master password/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create vault/i })).toBeInTheDocument();
  });

  it("hides confirmation when the vault already exists", () => {
    render(<LockScreen vaultExists={true} onUnlocked={() => {}} />);
    expect(screen.queryByLabelText(/confirm master password/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^unlock$/i })).toBeInTheDocument();
  });

  it("blocks creation until the passwords match and are long enough", () => {
    render(<LockScreen vaultExists={false} onUnlocked={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "longenough1" },
    });
    fireEvent.change(screen.getByLabelText(/confirm master password/i), {
      target: { value: "different" },
    });
    expect(screen.getByText(/don't match/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create vault/i })).toBeDisabled();
  });

  it("creates the vault and reports success", async () => {
    fakeApi.vaultCreate.mockResolvedValue(undefined);
    const onUnlocked = vi.fn();
    render(<LockScreen vaultExists={false} onUnlocked={onUnlocked} />);

    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "correct horse" },
    });
    fireEvent.change(screen.getByLabelText(/confirm master password/i), {
      target: { value: "correct horse" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create vault/i }));

    await vi.waitFor(() => expect(fakeApi.vaultCreate).toHaveBeenCalledWith("correct horse"));
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalled());
  });

  it("shows the error and stays locked when the password is wrong", async () => {
    fakeApi.vaultUnlock.mockRejectedValue("invalid master password");
    const onUnlocked = vi.fn();
    render(<LockScreen vaultExists={true} onUnlocked={onUnlocked} />);

    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^unlock$/i }));

    expect(await screen.findByText(/invalid master password/i)).toBeInTheDocument();
    expect(onUnlocked).not.toHaveBeenCalled();
  });
});
