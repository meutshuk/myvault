import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let menuHandler: ((action: string) => void) | null = null;
let syncHandler: (() => void) | null = null;
let syncFailedHandler: ((message: string) => void) | null = null;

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
    onSyncFailed: (handler: (message: string) => void) => {
      syncFailedHandler = handler;
      return Promise.resolve(() => {});
    },
    onSshOutput: vi.fn().mockResolvedValue(() => {}),
    onSshClosed: vi.fn().mockResolvedValue(() => {}),
    onSshConnected: vi.fn().mockResolvedValue(() => {}),
    onSshLatency: vi.fn().mockResolvedValue(() => {}),
    onSshHostKeyUnknown: vi.fn().mockResolvedValue(() => {}),
    onSshHostKeyMismatch: vi.fn().mockResolvedValue(() => {}),
  };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { VaultShell } from "./VaultShell";

const settings = { auto_lock_secs: 300, clipboard_clear_secs: 45, auto_sync_secs: 60, auto_update_check: true, background_lock_secs: 60 };

beforeEach(() => {
  resetFakeApi();
  menuHandler = null;
  syncHandler = null;
  syncFailedHandler = null;
  fakeApi.itemList.mockResolvedValue([]);
  localStorage.clear();
});

async function renderShell() {
  const onLocked = vi.fn();
  render(<VaultShell settings={settings} onLocked={onLocked} />);
  await screen.findByRole("heading", { name: /your vault is ready/i });
  return { onLocked };
}

/** Opens the shell on Home and goes to a section of the list from the sidebar. */
async function renderList(section = /^all items, /i) {
  render(<VaultShell settings={settings} onLocked={vi.fn()} />);
  await screen.findByRole("heading", { name: "Home" });
  fireEvent.click(screen.getByRole("button", { name: section }));
}

/** The names in the list, from top to bottom. */
function listed(): string[] {
  const list = screen.getByRole("region", { name: "Items" });
  return [...list.querySelectorAll(".row-name b")].map((name) => name.textContent ?? "");
}

describe("VaultShell with nothing saved", () => {
  it("offers to import, or to add a login by hand", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Import logins" }));
    expect(await screen.findByRole("heading", { name: /import and export/i })).toBeInTheDocument();
  });

  it.each([
    ["Add a login", "New login"],
    ["Credit card", "New credit card"],
    ["SSH key", "New SSH key"],
    ["SSH host", "New SSH host"],
    ["Secure note", "New secure note"],
  ])("opens the right form from %s, and comes back", async (action, heading) => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: /your vault is ready/i })).toBeInTheDocument();
  });

  it("is an ordinary vault while something is in the trash", async () => {
    fakeApi.trashList.mockResolvedValue([
      { id: "t1", item_type: "login", name: "Old", username: null, updated_at: "2026-01-01T00:00:00Z", trashed_at: 1, days_left: 9 },
    ]);
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Trash, 1" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /your vault is ready/i })).not.toBeInTheDocument();
  });
});

describe("VaultShell menu actions", () => {
  it("opens the server form from the File menu", async () => {
    await renderShell();
    act(() => menuHandler?.("new-ssh-host"));
    expect(await screen.findByRole("heading", { name: /new ssh host/i })).toBeInTheDocument();
  });

  it("switches the filter from the View menu", async () => {
    await renderShell();
    act(() => menuHandler?.("filter-host"));
    expect(screen.getByRole("button", { name: /^ssh hosts/i })).toHaveAttribute("aria-pressed", "true");
    act(() => menuHandler?.("filter-key"));
    expect(screen.getByRole("button", { name: /^ssh keys/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("goes Home and to the Trash from the View menu", async () => {
    await renderShell();
    act(() => menuHandler?.("trash"));
    expect(screen.getByRole("heading", { name: "Trash" })).toBeInTheDocument();
    act(() => menuHandler?.("home"));
    expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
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

  it("opens import and export in settings from the File menu", async () => {
    await renderShell();
    act(() => menuHandler?.("import-export"));
    expect(await screen.findByRole("heading", { name: /import and export/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /import and export/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("reloads items when a background sync completes", async () => {
    await renderShell();
    fakeApi.itemList.mockClear();

    act(() => syncHandler?.());

    await vi.waitFor(() => expect(fakeApi.itemList).toHaveBeenCalled());
  });
});

describe("VaultShell layout", () => {
  const items = [
    {
      id: "h1",
      item_type: "ssh_host",
      name: "prod-web-01",
      username: "deploy",
      subtitle: "deploy@10.0.0.4:22",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "l1",
      item_type: "login",
      name: "GitHub",
      username: "me",
      subtitle: null,
      updated_at: "2026-01-01T00:00:00Z",
    },
  ];

  it("counts items per section and filters the list", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.itemGet.mockResolvedValue({
      type: "login",
      name: "GitHub",
      username: "me",
      password: "x",
      urls: [],
      notes: "",
    });
    await renderList();

    const servers = screen.getByRole("button", { name: /^ssh hosts, 1$/i });
    expect(screen.getByRole("button", { name: /^all items, 2$/i })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(servers);
    expect(servers).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("deploy@10.0.0.4:22")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "SSH hosts 1" })).toBeInTheDocument();
    expect(listed()).toEqual(["prod-web-01"]);
  });

  it("lists only favorites in the Favorites section", async () => {
    fakeApi.itemList.mockResolvedValue([{ ...items[0], favorite: true }, items[1]]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    const favorites = await screen.findByRole("button", { name: /^favorites, 1$/i });
    fireEvent.click(favorites);

    expect(favorites).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Favorites 1" })).toBeInTheDocument();
    expect(screen.getByText("prod-web-01")).toBeInTheDocument();
    expect(screen.queryByText("GitHub")).not.toBeInTheDocument();
  });

  it("reloads the list after an item is starred", async () => {
    fakeApi.itemList.mockResolvedValue([items[1]]);
    fakeApi.itemGet.mockResolvedValue({
      type: "login",
      name: "GitHub",
      username: "me",
      password: "x",
      urls: [],
      notes: "",
    });
    fakeApi.itemSetFavorite.mockResolvedValue(undefined);
    await renderList();

    const star = await screen.findByRole("button", { name: /add to favorites/i });
    fakeApi.itemList.mockResolvedValue([{ ...items[1], favorite: true }]);
    fireEvent.click(star);

    await vi.waitFor(() => expect(fakeApi.itemSetFavorite).toHaveBeenCalledWith("l1", true));
    expect(await screen.findByRole("button", { name: /^favorites, 1$/i })).toBeInTheDocument();
  });

  it("shows a folder's items when it is chosen and goes back to All items", async () => {
    fakeApi.itemList.mockResolvedValue([{ ...items[0], folder_id: "f1" }, items[1]]);
    fakeApi.folderList.mockResolvedValue([{ id: "f1", name: "Work" }]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    const work = await screen.findByRole("button", { name: "Work, 1" });
    fireEvent.click(work);

    expect(work).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^all items, 2$/i })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("heading", { name: "Work 1" })).toBeInTheDocument();
    expect(screen.getByText("prod-web-01")).toBeInTheDocument();
    expect(screen.queryByText("GitHub")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^all items, 2$/i }));
    expect(screen.getByText("GitHub")).toBeInTheDocument();
    expect(work).toHaveAttribute("aria-pressed", "false");
  });

  it("creates a folder from the sidebar and shows it", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    fakeApi.folderSave.mockResolvedValue("f9");
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByText("prod-web-01");

    fakeApi.folderList.mockResolvedValue([{ id: "f9", name: "Work" }]);
    fireEvent.click(screen.getByRole("button", { name: "Add folder" }));
    fireEvent.change(screen.getByLabelText("Folder name"), { target: { value: "Work" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await vi.waitFor(() => expect(fakeApi.folderSave).toHaveBeenCalledWith(null, "Work"));
    expect(await screen.findByRole("button", { name: "Work, 0" })).toBeInTheDocument();
  });

  it("deletes the open folder from the manager and falls back to All items", async () => {
    fakeApi.itemList.mockResolvedValue([{ ...items[0], folder_id: "f1" }, items[1]]);
    fakeApi.folderList.mockResolvedValue([{ id: "f1", name: "Work" }]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    fakeApi.folderDelete.mockResolvedValue(undefined);
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: "Work, 1" }));
    expect(screen.getByRole("heading", { name: "Work 1" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Manage folders" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete Work" }));
    // After the delete, the item is out of the folder and the folder is gone.
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.folderList.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete folder" }));

    await vi.waitFor(() => expect(fakeApi.folderDelete).toHaveBeenCalledWith("f1"));
    expect(await screen.findByRole("heading", { name: "All items 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^all items, 2$/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("renames a folder from the manager", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.folderList.mockResolvedValue([{ id: "f1", name: "Work" }]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    fakeApi.folderSave.mockResolvedValue("f1");
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    await screen.findByRole("button", { name: "Work, 0" });
    fireEvent.click(screen.getByRole("button", { name: "Manage folders" }));
    fireEvent.click(await screen.findByRole("button", { name: "Rename Work" }));
    fireEvent.change(screen.getByLabelText("New name for Work"), { target: { value: "Office" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(fakeApi.folderSave).toHaveBeenCalledWith("f1", "Office"));
  });

  it("offers the folders when creating an item", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.folderList.mockResolvedValue([{ id: "f1", name: "Work" }]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByText("prod-web-01");

    act(() => menuHandler?.("new-login"));
    expect(await screen.findByRole("option", { name: "Work" })).toBeInTheDocument();
  });

  it("lists the most recently updated items first", async () => {
    fakeApi.itemList.mockResolvedValue([
      { ...items[1], updated_at: "2026-01-01T00:00:00Z" },
      { ...items[0], updated_at: "2026-03-01T00:00:00Z" },
    ]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    await renderList();
    expect(listed()).toEqual(["prod-web-01", "GitHub"]);
  });

  it("sorts the list by name when asked, and remembers it", async () => {
    fakeApi.itemList.mockResolvedValue([{ ...items[0], updated_at: "2026-03-01T00:00:00Z" }, items[1]]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    await renderList();

    fireEvent.click(screen.getByRole("button", { name: "Sort by: Last edited" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Name" }));
    expect(listed()).toEqual(["GitHub", "prod-web-01"]);
    expect(localStorage.getItem("myvault.sort")).toBe("name");
  });

  it("searches the whole vault from Home", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByText("prod-web-01");

    fireEvent.change(screen.getByLabelText(/search the vault/i), { target: { value: "git" } });
    expect(screen.queryByText("prod-web-01")).not.toBeInTheDocument();
    expect(listed()).toEqual(["GitHub"]);
  });

  it("says when a search finds nothing, and clears it", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    await renderList();
    fireEvent.change(screen.getByLabelText(/search the vault/i), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches “zzz”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(listed()).toHaveLength(2);
  });

  it("makes a credit card from the New item button", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByText("prod-web-01");

    fireEvent.click(screen.getByRole("button", { name: "New item" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Credit card" }));

    expect(await screen.findByRole("heading", { name: /new credit card/i })).toBeInTheDocument();
  });

  it("opens the card form from the File menu and saves a card", async () => {
    fakeApi.itemSave.mockResolvedValue("c9");
    await renderShell();
    act(() => menuHandler?.("new-card"));
    expect(await screen.findByRole("heading", { name: /new credit card/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Travel Visa" } });
    fireEvent.change(screen.getByLabelText("Card number"), { target: { value: "4111111111111111" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(fakeApi.itemSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ type: "card", name: "Travel Visa", number: "4111111111111111" }),
      ),
    );
    expect(await screen.findByText("Travel Visa added.")).toBeInTheDocument();
  });

  it("shows only credit cards from the sidebar and the View menu", async () => {
    fakeApi.itemList.mockResolvedValue([
      ...items,
      {
        id: "c1",
        item_type: "card",
        name: "Travel Visa",
        username: null,
        subtitle: "Visa •••• 4242",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByText("prod-web-01");

    fireEvent.click(screen.getByRole("button", { name: /^credit cards, 1$/i }));
    expect(screen.getByRole("heading", { name: "Credit cards 1" })).toBeInTheDocument();
    expect(screen.getByText("Travel Visa")).toBeInTheDocument();
    expect(screen.getByText("Visa •••• 4242")).toBeInTheDocument();
    expect(screen.queryByText("prod-web-01")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^all items/i }));
    act(() => menuHandler?.("filter-card"));
    expect(screen.getByRole("button", { name: /^credit cards/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("finds a card by its brand or last four digits", async () => {
    fakeApi.itemList.mockResolvedValue([
      {
        id: "c1",
        item_type: "card",
        name: "Travel",
        username: null,
        subtitle: "Visa •••• 4242",
        updated_at: "2026-01-01T00:00:00Z",
      },
      ...items,
    ]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByText("prod-web-01");

    fireEvent.change(screen.getByLabelText(/search the vault/i), { target: { value: "4242" } });
    expect(screen.getByText("Travel")).toBeInTheDocument();
    expect(screen.queryByText("GitHub")).not.toBeInTheDocument();
  });

  it("edits a card from its page in the card form", async () => {
    fakeApi.itemList.mockResolvedValue([
      {
        id: "c1",
        item_type: "card",
        name: "Travel Visa",
        username: null,
        subtitle: "Visa •••• 1111",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ]);
    fakeApi.itemGet.mockResolvedValue({
      type: "card",
      name: "Travel Visa",
      cardholder_name: "Alex Doe",
      number: "4111111111111111",
      exp_month: "09",
      exp_year: "2030",
      code: "123",
      pin: "",
      notes: "",
    });
    await renderList();

    fireEvent.click(await screen.findByRole("button", { name: /^edit$/i }));
    expect(await screen.findByRole("heading", { name: /edit credit card/i })).toBeInTheDocument();
    expect(screen.getByLabelText("Card number")).toHaveValue("4111 1111 1111 1111");
    expect(screen.getByLabelText("Expiry")).toHaveValue("09/30");
  });

  it("opens settings in place of the list, and leaves them by choosing something else", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: /^settings$/i }));

    expect(await screen.findByRole("heading", { name: /^security$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^settings$/i })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(screen.queryByRole("heading", { name: /^security$/i })).not.toBeInTheDocument();
  });

  it("shows that sync is off when no account is connected", async () => {
    await renderShell();
    expect(await screen.findByText(/sync is off/i)).toBeInTheDocument();
    expect(fakeApi.syncNow).not.toHaveBeenCalled();
  });

  it("syncs on start and reports a failed background sync", async () => {
    fakeApi.syncStatus.mockResolvedValue({
      configured: true,
      server_url: "https://vault.example.com",
      email: "user@example.com",
      device_id: "d1",
      pending_changes: 2,
      pending_uploads: 0,
    });
    await renderShell();
    await vi.waitFor(() => expect(fakeApi.syncNow).toHaveBeenCalled());
    expect(await screen.findByText("user@example.com")).toBeInTheDocument();

    act(() => syncFailedHandler?.("connection refused"));
    expect(await screen.findByText(/can’t sync right now/i)).toBeInTheDocument();
    expect(screen.getByText(/2 changes are waiting to sync/i)).toBeInTheDocument();
  });
});

const login = { type: "login", name: "GitHub", username: "me", password: "x", urls: [], notes: "" } as const;
const index = [
  { id: "l1", item_type: "login", name: "GitHub", username: "me", subtitle: null, favorite: true, updated_at: "2026-02-01T00:00:00Z" },
  { id: "h1", item_type: "ssh_host", name: "web-01", username: "deploy", subtitle: "deploy@10.0.0.4", updated_at: "2026-01-01T00:00:00Z" },
];

describe("VaultShell Home", () => {
  it("shows favourites and recent edits, and opens or copies from them", async () => {
    fakeApi.itemList.mockResolvedValue(index);
    fakeApi.itemGet.mockResolvedValue(login);
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    const favorites = await screen.findByRole("region", { name: "Favorites" });
    const recent = screen.getByRole("region", { name: "Recently edited" });
    expect(within(favorites).getByText("GitHub")).toBeInTheDocument();
    expect(within(recent).queryByText("GitHub")).not.toBeInTheDocument();
    expect(within(recent).getByText("web-01")).toBeInTheDocument();

    fireEvent.click(within(favorites).getByRole("button", { name: "Copy password of GitHub" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("l1", "password"));
    expect(await screen.findByText("Password copied. It clears in 45 s.")).toBeInTheDocument();
    expect(fakeApi.itemGet).not.toHaveBeenCalled();

    fireEvent.click(within(favorites).getByRole("button", { name: /^GitHub/ }));
    expect(await screen.findByRole("heading", { name: "GitHub", level: 1 })).toBeInTheDocument();
    expect(listed()).toEqual(["GitHub", "web-01"]);
  });
});

describe("VaultShell trash", () => {
  async function trashOpenItem() {
    fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
  }

  it("moves an item to the trash without asking, and takes it back with Undo", async () => {
    fakeApi.itemList.mockResolvedValue(index);
    fakeApi.itemGet.mockImplementation(async (id: string) => (id === "l1" ? login : new Promise(() => {})));
    fakeApi.itemTrash.mockResolvedValue(undefined);
    fakeApi.itemRestore.mockResolvedValue(undefined);
    await renderList();

    fakeApi.itemList.mockResolvedValue([index[1]]);
    await trashOpenItem();
    expect(await screen.findByText("GitHub moved to Trash.")).toBeInTheDocument();
    expect(fakeApi.itemTrash).toHaveBeenCalledWith("l1");
    await vi.waitFor(() => expect(listed()).toEqual(["web-01"]));

    fakeApi.itemList.mockResolvedValue(index);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(fakeApi.itemRestore).toHaveBeenCalledWith("l1"));
    expect(await screen.findByRole("heading", { name: "GitHub", level: 1 })).toBeInTheDocument();
  });

  it("asks first when a host needs the item", async () => {
    fakeApi.itemList.mockResolvedValue(index);
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.itemUsedBy.mockResolvedValue([{ id: "h1", name: "web-01" }]);
    fakeApi.itemTrash.mockResolvedValue(undefined);
    await renderList();

    await trashOpenItem();
    const question = await screen.findByRole("alertdialog", { name: "Move GitHub to the trash?" });
    expect(question).toHaveTextContent("Used by web-01. It can’t connect while this login is in the trash.");
    expect(fakeApi.itemTrash).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Move to trash" }));
    await vi.waitFor(() => expect(fakeApi.itemTrash).toHaveBeenCalledWith("l1"));
  });

  it("restores, and deletes for good only after asking", async () => {
    fakeApi.itemList.mockResolvedValue([index[1]]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    fakeApi.trashList.mockResolvedValue([{ ...index[0], trashed_at: 1, days_left: 9 }]);
    fakeApi.itemRestore.mockResolvedValue(undefined);
    fakeApi.itemDeleteForever.mockResolvedValue(undefined);
    await renderList(/^trash, 1$/i);

    expect(screen.queryByRole("region", { name: "Items" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore GitHub" }));
    await vi.waitFor(() => expect(fakeApi.itemRestore).toHaveBeenCalledWith("l1"));
    expect(await screen.findByText("GitHub restored.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete GitHub forever" }));
    expect(fakeApi.itemDeleteForever).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete forever" }));
    await vi.waitFor(() => expect(fakeApi.itemDeleteForever).toHaveBeenCalledWith("l1"));
  });
});

describe("VaultShell with unsaved changes", () => {
  /** Opens the editor of GitHub and changes its name. */
  async function editAndChange() {
    fakeApi.itemList.mockResolvedValue(index);
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.itemSave.mockResolvedValue("l1");
    const onLocked = vi.fn();
    render(<VaultShell settings={settings} onLocked={onLocked} />);
    fireEvent.click(await screen.findByRole("button", { name: /^all items, /i }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "GitHub work" } });
    return { onLocked };
  }

  const row = () => within(screen.getByRole("region", { name: "Items" })).getByRole("button", { name: /^web-01/ });

  it.each<[string, () => void]>([
    ["another item", () => fireEvent.click(row())],
    ["another section", () => fireEvent.click(screen.getByRole("button", { name: /^favorites/i }))],
    ["Home", () => fireEvent.click(screen.getByRole("button", { name: "Home" }))],
    ["the trash", () => fireEvent.click(screen.getByRole("button", { name: /^trash/i }))],
    ["settings", () => fireEvent.click(screen.getByRole("button", { name: /^settings$/i }))],
    ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
    ["Lock now", () => fireEvent.click(screen.getByRole("button", { name: /lock now/i }))],
    ["the menu bar", () => act(() => menuHandler?.("new-note"))],
    [
      "New item",
      () => {
        fireEvent.click(screen.getByRole("button", { name: "New item" }));
        fireEvent.click(screen.getByRole("menuitem", { name: "Login" }));
      },
    ],
  ])("asks before %s closes the editor", async (_, leave) => {
    const { onLocked } = await editAndChange();
    leave();
    expect(screen.getByRole("alertdialog", { name: "Save your changes to GitHub work?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Name")).toHaveValue("GitHub work");
    expect(onLocked).not.toHaveBeenCalled();
  });

  it("saves and then goes where the person was going", async () => {
    await editAndChange();
    fireEvent.click(screen.getByRole("button", { name: /^trash/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("heading", { name: "Trash" })).toBeInTheDocument();
    expect(fakeApi.itemSave).toHaveBeenCalledWith("l1", expect.objectContaining({ name: "GitHub work" }));
    expect(screen.getByText("Changes saved.")).toBeInTheDocument();
  });

  it("goes without saving when told to discard", async () => {
    await editAndChange();
    fireEvent.click(row());
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(fakeApi.itemSave).not.toHaveBeenCalled();
  });

  it("keeps the editor open while the list beside it is searched", async () => {
    await editAndChange();
    fireEvent.change(screen.getByLabelText(/search the vault/i), { target: { value: "web" } });
    expect(listed()).toEqual(["web-01"]);
    expect(screen.getByLabelText("Name")).toHaveValue("GitHub work");
  });
});

describe("VaultShell password check", () => {
  const items = [
    { id: "a", item_type: "login", name: "Streamly", username: "me", updated_at: "2026-12-02T00:00:00Z" },
    { id: "b", item_type: "login", name: "Printer", username: "admin", updated_at: "2026-12-01T00:00:00Z" },
  ];

  beforeEach(() => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.itemGet.mockResolvedValue({ type: "login", name: "Printer", username: "admin", password: "print22", urls: [], notes: "" });
    fakeApi.securityCheck.mockResolvedValue({
      checked: 2,
      problems: { b: [{ kind: "weak", why: "short", length: 7 }] },
      ignored: 0,
      leak_check: null,
    });
  });

  it("leads from Home to the login to fix, and back to Security", async () => {
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /1 login needs attention/ }));
    expect(screen.getByRole("heading", { name: "Security", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Security, 1 to fix" })).toHaveAttribute("aria-current", "page");

    fireEvent.click(screen.getByRole("button", { name: "Change password of Printer" }));
    expect(await screen.findByRole("heading", { name: "Edit login" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: "Security", level: 1 })).toBeInTheDocument();
  });

  it("opens from the View menu", async () => {
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByRole("heading", { name: "Home" });
    act(() => menuHandler?.("security"));
    expect(screen.getByRole("heading", { name: "Security", level: 1 })).toBeInTheDocument();
  });
});
