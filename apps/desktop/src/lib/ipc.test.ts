import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, listen } = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { api, onSyncCompleted, onVaultLocked } from "./ipc";

beforeEach(() => {
  invoke.mockReset();
  listen.mockReset();
  invoke.mockResolvedValue(undefined);
});

describe("ipc boundary", () => {
  it("maps vault commands to their Rust names", async () => {
    await api.vaultUnlock("pw");
    expect(invoke).toHaveBeenCalledWith("vault_unlock", { password: "pw" });

    await api.vaultLock();
    expect(invoke).toHaveBeenCalledWith("vault_lock");
  });

  it("passes item id and payload to item_save", async () => {
    const payload = {
      type: "login" as const,
      name: "GitHub",
      username: "user@example.com",
      password: "s3cret",
      urls: ["github.com"],
      notes: "",
    };
    await api.itemSave("id-1", payload);
    expect(invoke).toHaveBeenCalledWith("item_save", { id: "id-1", payload });

    await api.itemSave(null, payload);
    expect(invoke).toHaveBeenCalledWith("item_save", { id: null, payload });
  });

  it("requests a clipboard copy for a single field", async () => {
    await api.itemCopyField("id-1", "password");
    expect(invoke).toHaveBeenCalledWith("item_copy_field", {
      id: "id-1",
      field: "password",
    });
  });

  it("passes generator options through", async () => {
    const options = {
      length: 20,
      uppercase: true,
      lowercase: true,
      digits: true,
      symbols: true,
    };
    await api.generatePassword(options);
    expect(invoke).toHaveBeenCalledWith("generator_generate", { options });
  });

  it("subscribes to the vault-locked event", async () => {
    const handler = vi.fn();
    const unlisten = vi.fn();
    listen.mockResolvedValue(unlisten);

    const off = await onVaultLocked(handler);
    expect(listen).toHaveBeenCalledWith("vault-locked", expect.any(Function));

    const registered = listen.mock.calls[0][1] as (event: { payload: string | null }) => void;
    registered({ payload: "screen_off" });
    expect(handler).toHaveBeenLastCalledWith("screen_off");
    // An older core sends no reason: that is the idle timer.
    registered({ payload: null });
    expect(handler).toHaveBeenLastCalledWith("idle");

    off();
    expect(unlisten).toHaveBeenCalled();
  });

  it("subscribes to the sync-completed event", async () => {
    const handler = vi.fn();
    listen.mockResolvedValue(() => {});

    await onSyncCompleted(handler);
    expect(listen).toHaveBeenCalledWith("sync-completed", expect.any(Function));

    const registered = listen.mock.calls[0][1] as (event: {
      payload: { pushed: number; pulled: number; conflicts: number };
    }) => void;
    registered({ payload: { pushed: 1, pulled: 2, conflicts: 0 } });
    expect(handler).toHaveBeenCalledWith({ pushed: 1, pulled: 2, conflicts: 0 });
  });
});
