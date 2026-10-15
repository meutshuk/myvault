import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let menuHandler: ((action: string) => void) | null = null;
let syncHandler: (() => void) | null = null;

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return {
    ...actual,
    api: fakeApi,
    onMenu: (handler: (action: string) => void) => {
      menuHandler = handler;
      return Promise.resolve(() => {});
    },
    onSyncCompleted: (handler: () => void) => {
      syncHandler = handler;
      return Promise.resolve(() => {});
    },
    onSshOutput: vi.fn().mockResolvedValue(() => {}),
    onSshClosed: vi.fn().mockResolvedValue(() => {}),
    onSshHostKeyUnknown: vi.fn().mockResolvedValue(() => {}),
    onSshHostKeyMismatch: vi.fn().mockResolvedValue(() => {}),
  };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { VaultShell } from "./VaultShell";

const settings = { auto_lock_secs: 300, clipboard_clear_secs: 45, auto_sync_secs: 60 };

beforeEach(() => {
  resetFakeApi();
  menuHandler = null;
  syncHandler = null;
  fakeApi.itemList.mockResolvedValue([]);
});

async function renderShell() {
  const onLocked = vi.fn();
  render(<VaultShell settings={settings} onLocked={onLocked} />);
  await screen.findByText(/nothing saved yet/i);
  return { onLocked };
}

describe("VaultShell menu actions", () => {
  it("opens the SSH host form from the File menu", async () => {
    await renderShell();
    act(() => menuHandler?.("new-ssh-host"));
    expect(await screen.findByText(/new ssh host/i)).toBeInTheDocument();
  });

  it("switches the filter from the View menu", async () => {
    await renderShell();
    act(() => menuHandler?.("filter-ssh"));
    expect(screen.getByRole("button", { name: /^ssh/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("locks the vault from the MyVault menu", async () => {
    const { onLocked } = await renderShell();
    fakeApi.vaultLock.mockResolvedValue(undefined);

    await act(async () => {
      menuHandler?.("lock-vault");
    });

    await vi.waitFor(() => expect(fakeApi.vaultLock).toHaveBeenCalled());
    expect(onLocked).toHaveBeenCalled();
  });

  it("opens the import/export view from the File menu", async () => {
    await renderShell();
    act(() => menuHandler?.("import-export"));
    expect(await screen.findByRole("heading", { name: /import & export/i })).toBeInTheDocument();
  });

  it("reloads items when a background sync completes", async () => {
    await renderShell();
    fakeApi.itemList.mockClear();

    act(() => syncHandler?.());

    await vi.waitFor(() => expect(fakeApi.itemList).toHaveBeenCalled());
  });
});
