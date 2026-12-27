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

import type { ItemIndexEntry, TrashEntry } from "../lib/ipc";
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
  localStorage.clear();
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

const GONE: TrashEntry = {
  id: "9",
  name: "Old Gym",
  item_type: "login",
  username: "me@example.com",
  subtitle: null,
  updated_at: "2026-11-30T10:00:00Z",
  trashed_at: 1_796_000_000,
  days_left: 12,
};

const settings = { auto_lock_secs: 300, clipboard_clear_secs: 30, auto_sync_secs: 60, auto_update_check: true, background_lock_secs: 60 };

const pressBack = async () => {
  await waitFor(() => expect(backHandler).not.toBeNull());
  act(() => backHandler?.());
};

const goTo = (tab: string) =>
  fireEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("button", { name: tab }));

/** Opens the app on Home, with the vault loaded. */
async function renderHome() {
  const onLocked = vi.fn();
  render(<MobileShell settings={settings} onLocked={onLocked} />);
  await screen.findByRole("heading", { name: "Favorites" });
  return { onLocked };
}

/** Opens the app and goes to the vault tab. */
async function renderList() {
  await renderHome();
  goTo("Vault");
  await screen.findByRole("heading", { name: "All items 3" });
}

const open = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));

/** The names in the list that is showing, from top to bottom. */
const listed = () => [...document.querySelectorAll(".m-pane:not([hidden]) .row-name b")].map((name) => name.textContent);

async function openAws() {
  await renderList();
  open(/^AWS Root Console/);
  await screen.findByRole("heading", { name: "AWS Root Console" });
}

describe("MobileShell", () => {
  it("opens on Home without a back arrow", async () => {
    await renderHome();
    expect(screen.getByRole("heading", { name: "Home", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Favorites" })).getByText("AWS Root Console")).toBeInTheDocument();
    // What is a favorite is not listed a second time.
    const recent = within(screen.getByRole("region", { name: "Recently edited" }));
    expect(recent.getByText("prod-eu-1.internal")).toBeInTheDocument();
    expect(recent.queryByText("AWS Root Console")).not.toBeInTheDocument();
  });

  it("switches tabs from the bottom bar", async () => {
    await renderHome();
    goTo("Generator");
    expect(screen.getByRole("heading", { name: "Generator", level: 1 })).toBeInTheDocument();
  });

  it("sends the back button home from another tab, then exits from home", async () => {
    await renderHome();
    goTo("Settings");

    await pressBack();
    expect(screen.getByRole("heading", { name: "Home", level: 1 })).toBeInTheDocument();
    expect(exit).not.toHaveBeenCalled();

    await pressBack();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("locks the vault from the bar of any tab", async () => {
    fakeApi.vaultLock.mockResolvedValue(undefined);
    const { onLocked } = await renderHome();
    goTo("Generator");
    fireEvent.click(screen.getByRole("button", { name: "Lock vault" }));
    await waitFor(() => expect(onLocked).toHaveBeenCalled());
    expect(fakeApi.vaultLock).toHaveBeenCalled();
  });

  it("stops handling the back button when it unmounts", async () => {
    const { unmount } = render(<MobileShell onLocked={() => {}} />);
    await waitFor(() => expect(backHandler).not.toBeNull());
    unmount();
    await waitFor(() => expect(unregister).toHaveBeenCalled());
  });

  it("offers to import or add when nothing is saved, on Home and in the vault", async () => {
    fakeApi.itemList.mockResolvedValue([]);
    render(<MobileShell onLocked={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Your vault is ready" })).toBeInTheDocument();
    goTo("Vault");
    expect(screen.getByRole("heading", { name: "Your vault is ready" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Import logins" }));
    expect(screen.getByRole("heading", { name: "Import and export", level: 1 })).toBeInTheDocument();
  });

  it("says why when the vault cannot be read, and does not call it empty", async () => {
    fakeApi.itemList.mockRejectedValue("the vault is locked");
    render(<MobileShell onLocked={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("the vault is locked");
    expect(screen.queryByText("Your vault is ready")).not.toBeInTheDocument();
  });
});

describe("MobileShell vault list", () => {
  it("lists items newest first with what each one is", async () => {
    await renderList();
    expect(listed()).toEqual(["AWS Root Console", "prod-eu-1.internal", "Production DB Recovery Codes"]);
    expect(screen.getByRole("button", { name: /^AWS Root Console.*ops@acme.dev/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^prod-eu-1.internal.*deploy@10.24.8.12:2222/ })).toBeInTheDocument();
  });

  it("copies from a row through the Rust core, without opening the item", async () => {
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    await renderList();
    fireEvent.click(screen.getByRole("button", { name: "Copy password of AWS Root Console" }));
    await waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("1", "password"));
    expect(await screen.findByText(/Password copied.*30 s/)).toBeInTheDocument();
    expect(fakeApi.itemGet).not.toHaveBeenCalled();
  });

  it("filters as you type and offers to clear a search with no match", async () => {
    await renderList();
    const search = screen.getByLabelText("Search items");
    fireEvent.change(search, { target: { value: "recovery" } });
    expect(listed()).toEqual(["Production DB Recovery Codes"]);

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(listed()).toHaveLength(3);
    expect(search).toHaveValue("");
  });

  it("picks a kind or a folder from the chips, leaving out kinds there are none of", async () => {
    await renderList();
    const chips = within(screen.getByRole("group", { name: "Show" }));
    expect(chips.getAllByRole("button").map((chip) => chip.textContent)).toEqual([
      "All items",
      "Favorites",
      "Logins",
      "SSH hosts",
      "Secure notes",
      "Production",
    ]);

    fireEvent.click(chips.getByRole("button", { name: "Secure notes" }));
    expect(chips.getByRole("button", { name: "Secure notes" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Secure notes 1" })).toBeInTheDocument();

    fireEvent.click(chips.getByRole("button", { name: "Production" }));
    expect(chips.getByRole("button", { name: "Secure notes" })).toHaveAttribute("aria-pressed", "false");
    expect(listed()).toEqual(["prod-eu-1.internal"]);
  });

  it("sorts, and closes the menu with the back button before doing anything else", async () => {
    fakeApi.itemList.mockResolvedValue([ITEMS[1], ITEMS[0], ITEMS[2]].map((item, at) => ({ ...item, updated_at: `2026-12-0${5 - at}T10:00:00Z` })));
    await renderList();
    expect(listed()).toEqual(["prod-eu-1.internal", "AWS Root Console", "Production DB Recovery Codes"]);
    fireEvent.click(screen.getByRole("button", { name: "Sort by: Last edited" }));
    await pressBack();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Vault", level: 1 })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Sort by: Last edited" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Name" }));
    expect(listed()).toEqual(["AWS Root Console", "prod-eu-1.internal", "Production DB Recovery Codes"]);
    expect(screen.getByRole("button", { name: "Sort by: Name" })).toBeInTheDocument();
  });
});

describe("MobileShell item", () => {
  it("shows an item's name once, and keeps the search on return", async () => {
    await renderList();
    fireEvent.change(screen.getByLabelText("Search items"), { target: { value: "aws" } });
    open(/^AWS Root Console/);
    expect(await screen.findAllByRole("heading", { name: /AWS Root Console/ })).toHaveLength(1);
    expect(fakeApi.itemGet).toHaveBeenCalledWith("1");
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Search items")).toHaveValue("aws");
    expect(listed()).toEqual(["AWS Root Console"]);
  });

  it("moves an item to the trash and brings it back with Undo", async () => {
    fakeApi.itemTrash.mockResolvedValue(undefined);
    fakeApi.itemRestore.mockResolvedValue(undefined);
    fakeApi.itemUsedBy.mockResolvedValue([]);
    await openAws();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    await waitFor(() => expect(fakeApi.itemTrash).toHaveBeenCalledWith("1"));
    expect(await screen.findByRole("heading", { name: "Vault", level: 1 })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(fakeApi.itemRestore).toHaveBeenCalledWith("1"));
  });

  it("restores from the trash, which opens from Home", async () => {
    fakeApi.trashList.mockResolvedValue([GONE]);
    fakeApi.itemRestore.mockResolvedValue(undefined);
    await renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "Trash, 1" }));
    expect(screen.getByRole("heading", { name: "Trash", level: 1 })).toBeInTheDocument();
    expect(screen.getByText("12 days left")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore Old Gym" }));
    await waitFor(() => expect(fakeApi.itemRestore).toHaveBeenCalledWith("9"));

    await pressBack();
    expect(screen.getByRole("heading", { name: "Home", level: 1 })).toBeInTheDocument();
  });

  it("asks before deleting for good, and the back button answers no", async () => {
    fakeApi.trashList.mockResolvedValue([GONE]);
    await renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "Trash, 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Old Gym forever" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await pressBack();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Trash", level: 1 })).toBeInTheDocument();
    expect(fakeApi.itemDeleteForever).not.toHaveBeenCalled();
  });
});

describe("MobileShell add and edit", () => {
  it("offers the five kinds from the plus button", async () => {
    await renderHome();
    fireEvent.click(screen.getByRole("button", { name: "New item" }));
    expect(screen.getAllByRole("menuitem").map((option) => option.textContent)).toEqual([
      "Login",
      "Credit card",
      "SSH key",
      "SSH host",
      "Secure note",
    ]);
  });

  it("creates a login and opens it", async () => {
    fakeApi.itemSave.mockResolvedValue("9");
    await renderList();
    fireEvent.click(screen.getByRole("button", { name: "New item" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Login" }));
    expect(screen.getByRole("heading", { name: "New login", level: 1 })).toBeInTheDocument();
    // The editor has the screen to itself.
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Fastmail" } });
    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "me@fastmail.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw-for-test" } });
    fakeApi.itemList.mockResolvedValue([...ITEMS, entry({ id: "9", name: "Fastmail" })]);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(fakeApi.itemSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ type: "login", name: "Fastmail", username: "me@fastmail.com", password: "pw-for-test" }),
      ),
    );
    await waitFor(() => expect(fakeApi.itemGet).toHaveBeenCalledWith("9"));
    expect(await screen.findByText("Fastmail added.")).toBeInTheDocument();
    // One step back leaves the list, not the editor.
    await pressBack();
    expect(screen.getByRole("heading", { name: "All items 4" })).toBeInTheDocument();
  });

  it("edits an item and returns to it", async () => {
    fakeApi.itemSave.mockResolvedValue("1");
    await openAws();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("heading", { name: "Edit login", level: 1 })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "new@acme.dev" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(fakeApi.itemSave).toHaveBeenCalledWith("1", expect.objectContaining({ username: "new@acme.dev" })),
    );
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("cancels an unchanged edit straight away", async () => {
    await openAws();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(fakeApi.itemSave).not.toHaveBeenCalled();
  });

  it("asks before the back button throws away changes", async () => {
    await openAws();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "new@acme.dev" } });

    await pressBack();
    expect(screen.getByRole("alertdialog", { name: /save your changes/i })).toBeInTheDocument();
    // Pressing it again only closes the question.
    await pressBack();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Email or username")).toHaveValue("new@acme.dev");

    await pressBack();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(fakeApi.itemSave).not.toHaveBeenCalled();
  });
});

describe("MobileShell generator", () => {
  it("makes a password on open, copies it through Rust, and makes another on request", async () => {
    fakeApi.generatorCopy.mockResolvedValue(undefined);
    await renderHome();
    goTo("Generator");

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
    await renderHome();
    goTo("Generator");
    await screen.findByText("Xk9#generated-Pw");

    fireEvent.change(screen.getByLabelText("Length"), { target: { value: "32" } });
    await waitFor(() =>
      expect(fakeApi.generatePassword).toHaveBeenLastCalledWith(expect.objectContaining({ length: 32 })),
    );
  });

  it("shows an error when the copy fails", async () => {
    fakeApi.generatorCopy.mockRejectedValue("the vault is locked");
    await renderHome();
    goTo("Generator");
    await screen.findByText("Xk9#generated-Pw");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText(/locked/i)).toBeInTheDocument();
  });
});

describe("MobileShell settings", () => {
  it("lists the sections and opens one with a back arrow", async () => {
    await renderHome();
    goTo("Settings");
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
    goTo("Settings");
    fireEvent.click(screen.getByRole("button", { name: /Security/ }));

    fireEvent.change(await screen.findByLabelText("Lock when idle"), { target: { value: "900" } });
    await waitFor(() => expect(fakeApi.settingsSet).toHaveBeenCalledWith({ ...settings, auto_lock_secs: 900 }));
    expect(onSettingsChanged).toHaveBeenCalledWith({ ...settings, auto_lock_secs: 900 });
  });

  it("offers to choose MyVault as the autofill service and opens Android's screen", async () => {
    fakeApi.autofillOpenSettings.mockResolvedValue(undefined);
    await renderHome();
    goTo("Settings");

    fireEvent.click(await screen.findByRole("button", { name: "Choose MyVault" }));
    expect(fakeApi.autofillOpenSettings).toHaveBeenCalled();
  });

  it("says when autofill is on, and checks again when the app comes back", async () => {
    await renderHome();
    goTo("Settings");
    await screen.findByRole("button", { name: "Choose MyVault" });

    fakeApi.autofillStatus.mockResolvedValue({ supported: true, enabled: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("On")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose MyVault" })).not.toBeInTheDocument();
  });

  it("checks again when the window regains focus", async () => {
    await renderHome();
    goTo("Settings");
    await screen.findByRole("button", { name: "Choose MyVault" });

    fakeApi.autofillStatus.mockResolvedValue({ supported: true, enabled: true });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("On")).toBeInTheDocument();
  });

  it("leaves the autofill card out where the phone has no autofill", async () => {
    fakeApi.autofillStatus.mockResolvedValue({ supported: false, enabled: false });
    await renderHome();
    goTo("Settings");
    await waitFor(() => expect(fakeApi.autofillStatus).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Autofill" })).not.toBeInTheDocument();
  });
});

describe("MobileShell biometric switch", () => {
  const off = { supported: true, enabled: false, usable: false, denied: null };

  async function openSecurity() {
    await renderHome();
    goTo("Settings");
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
    await renderHome();
    goTo("Settings");
    fireEvent.click(screen.getByRole("button", { name: /Security/ }));
    await screen.findByLabelText("Lock when idle");
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});

describe("the password check on the phone", () => {
  it("opens from Home, leads to the editor, and back", async () => {
    fakeApi.securityCheck.mockResolvedValue({
      checked: 1,
      problems: { "1": [{ kind: "weak", why: "common" }] },
      ignored: 0,
      leak_check: null,
    });
    render(<MobileShell onLocked={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /1 login needs attention/ }));
    expect(screen.getByRole("heading", { name: "Security", level: 1 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change password of AWS Root Console" }));
    expect(await screen.findByRole("heading", { name: "Edit login" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "Home" })).toBeInTheDocument();
  });
});
