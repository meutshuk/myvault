import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/app", () => ({
  onBackButtonPress: vi.fn().mockResolvedValue({ unregister: vi.fn() }),
  exit: vi.fn(),
}));

vi.mock("./lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/ipc")>();
  const { fakeApi } = await import("./test/fakeIpc");
  const noopListener = vi.fn().mockResolvedValue(() => {});
  return {
    ...actual,
    api: fakeApi,
    onVaultLocked: noopListener,
    onVaultLoggedOut: noopListener,
    onSyncCompleted: noopListener,
    onMenu: noopListener,
    onSshOutput: noopListener,
    onSshClosed: noopListener,
    onSshConnected: noopListener,
    onSshLatency: noopListener,
    onSyncFailed: noopListener,
    onSshHostKeyUnknown: noopListener,
    onSshHostKeyMismatch: noopListener,
  };
});

import App from "./App";
import { fakeApi, resetFakeApi } from "./test/fakeIpc";

beforeEach(() => resetFakeApi());

describe("App", () => {
  it("offers sign in and account creation when no vault exists", async () => {
    fakeApi.vaultStatus.mockResolvedValue({ exists: false, unlocked: false });
    render(<App />);
    expect(await screen.findByRole("button", { name: /create account/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  it("shows the unlock screen when the vault exists but is locked", async () => {
    fakeApi.vaultStatus.mockResolvedValue({ exists: true, unlocked: false });
    render(<App />);
    expect(await screen.findByRole("button", { name: /^unlock$/i })).toBeInTheDocument();
  });

  it("shows the workbench with an empty state when unlocked", async () => {
    fakeApi.vaultStatus.mockResolvedValue({ exists: true, unlocked: true });
    fakeApi.itemList.mockResolvedValue([]);
    fakeApi.settingsGet.mockResolvedValue({
      auto_lock_secs: 300,
      clipboard_clear_secs: 45,
      auto_sync_secs: 60,
      auto_update_check: true,
      background_lock_secs: 60,
    });

    render(<App />);

    expect(await screen.findByRole("button", { name: /new item/i })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: /your vault is ready/i })).toBeInTheDocument();
    expect(fakeApi.itemList).toHaveBeenCalled();
  });

  it("shows the phone shell on Android instead of the desktop workbench", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Linux; Android 16; Pixel 6 Pro) AppleWebKit/537.36 Mobile Safari/537.36",
    );
    fakeApi.vaultStatus.mockResolvedValue({ exists: true, unlocked: true });
    fakeApi.itemList.mockResolvedValue([]);
    fakeApi.settingsGet.mockResolvedValue({
      auto_lock_secs: 300,
      clipboard_clear_secs: 45,
      auto_sync_secs: 60,
      auto_update_check: true,
      background_lock_secs: 60,
    });

    render(<App />);

    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(await screen.findByText("Your vault is empty")).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it("surfaces a status failure", async () => {
    fakeApi.vaultStatus.mockRejectedValue("database error");
    render(<App />);
    expect(await screen.findByText(/database error/i)).toBeInTheDocument();
  });
});
