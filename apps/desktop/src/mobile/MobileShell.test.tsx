import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

// The shell listens for SSH events; in a test there is no Tauri to listen to.
const sshListeners = vi.hoisted(() =>
  Object.fromEntries(
    ["Output", "Connected", "Latency", "Closed", "HostKeyUnknown", "HostKeyMismatch"].map((name) => [
      `onSsh${name}`,
      vi.fn().mockResolvedValue(() => {}),
    ]),
  ),
);

vi.mock("../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ipc")>();
  const { fakeApi } = await import("../test/fakeIpc");
  return {
    ...actual,
    api: fakeApi,
    onSyncCompleted: vi.fn().mockResolvedValue(() => {}),
    onSyncFailed: vi.fn().mockResolvedValue(() => {}),
    ...sshListeners,
  };
});

import type { ItemIndexEntry } from "../lib/ipc";
import { fakeApi, resetFakeApi } from "../test/fakeIpc";
import { MobileShell } from "./MobileShell";

const entry = (over: Partial<ItemIndexEntry> & Pick<ItemIndexEntry, "id" | "name">): ItemIndexEntry => ({
  item_type: "login",
  username: null,
  subtitle: null,
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

const ITEMS: ItemIndexEntry[] = [
  entry({ id: "1", name: "AWS Root Console", username: "ops@acme.dev", favorite: true, updated_at: "2026-12-05T10:00:00Z" }),
  entry({ id: "2", name: "prod-eu-1.internal", item_type: "ssh_host", subtitle: "deploy@10.24.8.12:2222", folder_id: "f1" }),
  entry({ id: "3", name: "Production DB Recovery Codes", item_type: "note" }),
];

beforeEach(() => {
  resetFakeApi();
  backHandler = null;
  unregister.mockClear();
  exit.mockClear();
  fakeApi.generatePassword.mockResolvedValue("Xk9#generated-Pw");
  fakeApi.itemList.mockResolvedValue(ITEMS);
  fakeApi.folderList.mockResolvedValue([{ id: "f1", name: "Production" }]);
  fakeApi.itemGet.mockResolvedValue({
    type: "login",
    name: "AWS Root Console",
    username: "ops@acme.dev",
    password: "s3cret",
    urls: ["aws.amazon.com"],
    notes: "",
  });
});

const pressBack = async () => {
  await waitFor(() => expect(backHandler).not.toBeNull());
  act(() => backHandler?.());
};

const rows = () => document.querySelectorAll(".m-row");

describe("MobileShell", () => {
  it("opens on the vault tab with a menu button and no back arrow", async () => {
    render(<MobileShell onLocked={() => {}} />);
    expect(screen.getByRole("heading", { name: "Vault", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open menu" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    await screen.findByText("All items (3)");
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

describe("MobileShell vault list", () => {
  it("lists items newest first with what each one is", async () => {
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");
    expect([...rows()].map((row) => row.querySelector(".m-row-name")?.textContent)).toEqual([
      "AWS Root Console",
      "prod-eu-1.internal",
      "Production DB Recovery Codes",
    ]);
    expect(within(rows()[0] as HTMLElement).getByRole("img", { name: "Favorite" })).toBeInTheDocument();
    expect(rows()[1]).toHaveTextContent("deploy@10.24.8.12:2222");
  });

  it("filters as you type and offers to clear a search with no match", async () => {
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");

    fireEvent.change(screen.getByLabelText("Search items"), { target: { value: "recovery" } });
    expect(screen.getByText("All items (1)")).toBeInTheDocument();
    expect(screen.getByText("Search results")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search items"), { target: { value: "zzz" } });
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show all items" }));
    expect(screen.getByText("All items (3)")).toBeInTheDocument();
    expect(screen.getByLabelText("Search items")).toHaveValue("");
  });

  it("says so when the vault is empty", async () => {
    fakeApi.itemList.mockResolvedValue([]);
    render(<MobileShell onLocked={() => {}} />);
    expect(await screen.findByText("Your vault is empty")).toBeInTheDocument();
  });

  it("picks a section or a folder from the menu", async () => {
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const drawer = screen.getByRole("dialog", { name: "Vault sections" });
    expect(within(drawer).getByRole("button", { name: /Favorites\s*1/ })).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole("button", { name: /Secure notes/ }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Secure notes (1)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(screen.getByRole("button", { name: /Production\s*1/ }));
    expect(screen.getByText("Production (1)")).toBeInTheDocument();
    expect(rows()[0]).toHaveTextContent("prod-eu-1.internal");
  });

  it("closes the menu with the back button before doing anything else", async () => {
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    await pressBack();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(exit).not.toHaveBeenCalled();
  });
});

describe("MobileShell item", () => {
  it("opens an item with Edit but no Connect, and keeps the search on return", async () => {
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");
    fireEvent.change(screen.getByLabelText("Search items"), { target: { value: "aws" } });

    fireEvent.click(rows()[0] as HTMLElement);
    expect(await screen.findByRole("heading", { name: "AWS Root Console", level: 1, hidden: false })).toBeInTheDocument();
    expect(fakeApi.itemGet).toHaveBeenCalledWith("1");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /connect/i })).not.toBeInTheDocument();

    await pressBack();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Search items")).toHaveValue("aws");
    expect(screen.getByText("All items (1)")).toBeInTheDocument();
  });

  it("copies a field through the Rust core and returns to the list after a delete", async () => {
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    fakeApi.itemDelete.mockResolvedValue(undefined);
    render(<MobileShell settings={{ auto_lock_secs: 300, clipboard_clear_secs: 30, auto_sync_secs: 60, auto_update_check: true, background_lock_secs: 60 }} onLocked={() => {}} />);
    await screen.findByText("All items (3)");
    fireEvent.click(rows()[0] as HTMLElement);
    await screen.findByText("ops@acme.dev", { selector: ".value-main *, .value-main" }).catch(() => null);

    fireEvent.click(await screen.findByRole("button", { name: /copy password/i }));
    await waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("1", "password"));
    expect(await screen.findByText(/clears in 30 s/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /delete login/i }));
    fireEvent.click(screen.getByRole("button", { name: "Delete login" }));
    await waitFor(() => expect(fakeApi.itemDelete).toHaveBeenCalledWith("1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument());
  });
});

describe("MobileShell add and edit", () => {
  it("offers the five kinds from the plus button, and goes back to the list", async () => {
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");

    fireEvent.click(screen.getByRole("button", { name: "New item" }));
    expect(within(screen.getByRole("banner")).getByRole("heading", { name: "New item" })).toBeInTheDocument();
    for (const label of ["Create a login", "Add a credit card", "Store an SSH key", "Store an SSH host", "Create a secure note"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "New item" })).not.toBeInTheDocument();

    await pressBack();
    expect(screen.getByText("All items (3)")).toBeInTheDocument();
  });

  it("creates a login and opens it", async () => {
    fakeApi.itemSave.mockResolvedValue("9");
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");

    fireEvent.click(screen.getByRole("button", { name: "New item" }));
    fireEvent.click(screen.getByRole("button", { name: "Create a login" }));
    expect(within(screen.getByRole("banner")).getByRole("heading", { name: "New login" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "Fastmail" } });
    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "me@fastmail.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw-for-test" } });
    fakeApi.itemList.mockResolvedValue([...ITEMS, entry({ id: "9", name: "Fastmail" })]);
    fireEvent.click(screen.getByRole("button", { name: "Create login" }));

    await waitFor(() =>
      expect(fakeApi.itemSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ type: "login", name: "Fastmail", username: "me@fastmail.com", password: "pw-for-test" }),
      ),
    );
    await waitFor(() => expect(fakeApi.itemGet).toHaveBeenCalledWith("9"));
    // One step back leaves the list, not the picker.
    await pressBack();
    expect(screen.getByText("All items (4)")).toBeInTheDocument();
  });

  it("edits an item and returns to it", async () => {
    fakeApi.itemSave.mockResolvedValue("1");
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");
    fireEvent.click(rows()[0] as HTMLElement);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));

    expect(
      await within(screen.getByRole("banner")).findByRole("heading", { name: "Edit AWS Root Console" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Email or username")).toHaveValue("ops@acme.dev");
    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "new@acme.dev" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(fakeApi.itemSave).toHaveBeenCalledWith("1", expect.objectContaining({ username: "new@acme.dev" })),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });

  it("cancels an edit without saving", async () => {
    render(<MobileShell onLocked={() => {}} />);
    await screen.findByText("All items (3)");
    fireEvent.click(rows()[0] as HTMLElement);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(fakeApi.itemSave).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
  });
});

describe("MobileShell generator", () => {
  it("makes a password on open, copies it through Rust, and makes another on request", async () => {
    fakeApi.generatorCopy.mockResolvedValue(undefined);
    render(<MobileShell settings={{ auto_lock_secs: 300, clipboard_clear_secs: 30, auto_sync_secs: 60, auto_update_check: true, background_lock_secs: 60 }} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Generator" }));

    expect(await screen.findByText("Xk9#generated-Pw")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(fakeApi.generatorCopy).toHaveBeenCalledWith("Xk9#generated-Pw"));
    expect(await screen.findByText(/clipboard clears in 30 s/i)).toBeInTheDocument();

    fakeApi.generatePassword.mockResolvedValue("second-Pw-1!");
    fireEvent.click(screen.getByRole("button", { name: "New password" }));
    expect(await screen.findByText("second-Pw-1!")).toBeInTheDocument();
    expect(screen.queryByText(/clipboard clears/i)).not.toBeInTheDocument();
  });

  it("makes a new password when the length changes", async () => {
    render(<MobileShell onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Generator" }));
    await screen.findByText("Xk9#generated-Pw");

    fireEvent.change(screen.getByLabelText("Length"), { target: { value: "32" } });
    await waitFor(() =>
      expect(fakeApi.generatePassword).toHaveBeenLastCalledWith(expect.objectContaining({ length: 32 })),
    );
  });

  it("shows an error when the copy fails", async () => {
    fakeApi.generatorCopy.mockRejectedValue("the vault is locked");
    render(<MobileShell onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Generator" }));
    await screen.findByText("Xk9#generated-Pw");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText(/locked/i)).toBeInTheDocument();
  });
});

describe("MobileShell settings", () => {
  const settings = { auto_lock_secs: 300, clipboard_clear_secs: 45, auto_sync_secs: 60, auto_update_check: true, background_lock_secs: 60 };

  it("lists the sections and opens one with a back arrow", async () => {
    render(<MobileShell settings={settings} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    for (const label of ["Security", "Account and devices", "Import and export"]) {
      expect(screen.getByRole("button", { name: new RegExp(label) })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: /Security/ }));
    expect(within(screen.getByRole("banner")).getByRole("heading", { name: "Security" })).toBeInTheDocument();
    expect(await screen.findByLabelText("Lock when idle")).toBeInTheDocument();

    await pressBack();
    expect(screen.getByRole("button", { name: /Import and export/ })).toBeInTheDocument();
  });

  it("saves a security setting and tells the app", async () => {
    const onSettingsChanged = vi.fn();
    render(<MobileShell settings={settings} onSettingsChanged={onSettingsChanged} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: /Security/ }));

    fireEvent.change(await screen.findByLabelText("Lock when idle"), { target: { value: "900" } });
    await waitFor(() => expect(fakeApi.settingsSet).toHaveBeenCalledWith({ ...settings, auto_lock_secs: 900 }));
    expect(onSettingsChanged).toHaveBeenCalledWith({ ...settings, auto_lock_secs: 900 });
  });

  it("offers to choose MyVault as the autofill service and opens Android's screen", async () => {
    fakeApi.autofillOpenSettings.mockResolvedValue(undefined);
    render(<MobileShell settings={settings} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    fireEvent.click(await screen.findByRole("button", { name: "Choose MyVault" }));
    expect(fakeApi.autofillOpenSettings).toHaveBeenCalled();
  });

  it("says when autofill is on, and checks again when the app comes back", async () => {
    render(<MobileShell settings={settings} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("button", { name: "Choose MyVault" });

    fakeApi.autofillStatus.mockResolvedValue({ supported: true, enabled: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("On")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose MyVault" })).not.toBeInTheDocument();
  });

  it("checks again when the window regains focus", async () => {
    render(<MobileShell settings={settings} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("button", { name: "Choose MyVault" });

    fakeApi.autofillStatus.mockResolvedValue({ supported: true, enabled: true });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("On")).toBeInTheDocument();
  });

  it("leaves the autofill card out where the phone has no autofill", async () => {
    fakeApi.autofillStatus.mockResolvedValue({ supported: false, enabled: false });
    render(<MobileShell settings={settings} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => expect(fakeApi.autofillStatus).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Autofill" })).not.toBeInTheDocument();
  });
});

describe("MobileShell biometric switch", () => {
  const settings = { auto_lock_secs: 300, clipboard_clear_secs: 45, auto_sync_secs: 60, auto_update_check: false, background_lock_secs: 60 };
  const off = { supported: true, enabled: false, usable: false, denied: null };

  async function openSecurity() {
    render(<MobileShell settings={settings} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: /Security/ }));
    return screen.findByRole("switch");
  }

  it("turns biometric unlock on, which asks for the biometric", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue(off);
    fakeApi.deviceUnlockEnable.mockResolvedValue("enabled");
    const toggle = await openSecurity();
    expect(toggle).not.toBeChecked();

    fakeApi.deviceUnlockStatus.mockResolvedValue({ ...off, enabled: true, usable: true });
    fireEvent.click(toggle);
    await waitFor(() => expect(fakeApi.deviceUnlockEnable).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
  });

  it("stays off when the prompt is cancelled", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue(off);
    fakeApi.deviceUnlockEnable.mockResolvedValue("cancelled");
    fireEvent.click(await openSecurity());
    await waitFor(() => expect(fakeApi.deviceUnlockEnable).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("switch")).not.toBeChecked());
  });

  it("turns it off", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue({ ...off, enabled: true, usable: true });
    fakeApi.deviceUnlockDisable.mockResolvedValue(undefined);
    const toggle = await openSecurity();
    expect(toggle).toBeChecked();

    fakeApi.deviceUnlockStatus.mockResolvedValue(off);
    fireEvent.click(toggle);
    await waitFor(() => expect(fakeApi.deviceUnlockDisable).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("switch")).not.toBeChecked());
  });

  it("explains when no strong fingerprint or face is set up, and cannot be turned on", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue({ ...off, supported: false });
    const toggle = await openSecurity();
    expect(toggle).toBeDisabled();
    expect(screen.getByText(/add a fingerprint or face/i)).toBeInTheDocument();
  });

  it("shows an error if turning it on fails", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue(off);
    fakeApi.deviceUnlockEnable.mockRejectedValue("internal error");
    fireEvent.click(await openSecurity());
    expect(await screen.findByText(/internal error/i)).toBeInTheDocument();
  });

  it("is left out on a phone without the native side (the desktop)", async () => {
    fakeApi.deviceUnlockStatus.mockRejectedValue("unavailable");
    render(<MobileShell settings={settings} onLocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: /Security/ }));
    await screen.findByLabelText("Lock when idle");
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});
