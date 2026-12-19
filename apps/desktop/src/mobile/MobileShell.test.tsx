import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let backHandler: (() => void) | null = null;
const unregister = vi.fn();
const exit = vi.fn();

vi.mock("@tauri-apps/api/app", () => ({
  onBackButtonPress: vi.fn((handler: () => void) => {
    backHandler = handler;
    return Promise.resolve({ unregister });
  }),
  exit: (code: number) => exit(code),
}));

vi.mock("../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ipc")>();
  const { fakeApi } = await import("../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../test/fakeIpc";
import { MobileShell } from "./MobileShell";

beforeEach(() => {
  resetFakeApi();
  backHandler = null;
  unregister.mockClear();
  exit.mockClear();
});

const pressBack = async () => {
  await waitFor(() => expect(backHandler).not.toBeNull());
  act(() => backHandler?.());
};

describe("MobileShell", () => {
  it("opens on the vault tab with no back arrow", () => {
    render(<MobileShell onLocked={() => {}} />);
    expect(screen.getByRole("heading", { name: "Vault", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
  });

  it("switches tabs from the bottom bar", () => {
    render(<MobileShell onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Generator" }));
    expect(screen.getByRole("heading", { name: "Generator", level: 1 })).toBeInTheDocument();
  });

  it("sends the back button home from another tab, then exits from home", async () => {
    render(<MobileShell onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    await pressBack();
    expect(screen.getByRole("heading", { name: "Vault", level: 1 })).toBeInTheDocument();
    expect(exit).not.toHaveBeenCalled();

    await pressBack();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("locks the vault from settings", async () => {
    fakeApi.vaultLock.mockResolvedValue(undefined);
    const onLocked = vi.fn();
    render(<MobileShell onLocked={onLocked} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: /lock vault/i }));
    await waitFor(() => expect(onLocked).toHaveBeenCalled());
    expect(fakeApi.vaultLock).toHaveBeenCalled();
  });

  it("stops handling the back button when it unmounts", async () => {
    const { unmount } = render(<MobileShell onLocked={() => {}} />);
    await waitFor(() => expect(backHandler).not.toBeNull());
    unmount();
    await waitFor(() => expect(unregister).toHaveBeenCalled());
  });
});
