import { act, fireEvent, render, screen } from "@testing-library/react";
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
});

async function renderShell() {
  const onLocked = vi.fn();
  render(<VaultShell settings={settings} onLocked={onLocked} />);
  await screen.findByRole("heading", { name: /your vault is ready/i });
  return { onLocked };
}

describe("VaultShell with nothing saved", () => {
  it("offers a starter card for each common kind of item", async () => {
    await renderShell();
    for (const action of ["Add first login", "Add SSH key", "Add SSH host", "Add note"]) {
      expect(screen.getByRole("button", { name: action })).toBeInTheDocument();
    }
  });

  it.each([
    ["Add first login", /new login/i],
    ["Add SSH key", /new ssh key/i],
    ["Add SSH host", /new ssh host/i],
    ["Add note", /new (secure )?note/i],
  ])("opens the right form from the %s card", async (action, heading) => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /your vault is ready/i })).not.toBeInTheDocument();
  });

  it("opens the full list of item types, which has credit cards", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: "See every kind of item" }));
    expect(await screen.findByRole("heading", { name: /create a vault item/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a credit card" })).toBeInTheDocument();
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
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    const servers = await screen.findByRole("button", { name: /^ssh hosts, 1$/i });
    expect(screen.getByRole("button", { name: /^all items, 2$/i })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(servers);
    expect(servers).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("deploy@10.0.0.4:22")).toBeInTheDocument();
    expect(screen.getByText("SSH hosts (1)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^github/i })).not.toBeInTheDocument();
  });

  it("lists only favorites in the Favorites section", async () => {
    fakeApi.itemList.mockResolvedValue([{ ...items[0], favorite: true }, items[1]]);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    const favorites = await screen.findByRole("button", { name: /^favorites, 1$/i });
    fireEvent.click(favorites);

    expect(favorites).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Favorites (1)")).toBeInTheDocument();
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
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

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
    expect(screen.getByText("Work (1)")).toBeInTheDocument();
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
    expect(screen.getByText("Work (1)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Manage folders" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete Work" }));
    // After the delete, the item is out of the folder and the folder is gone.
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.folderList.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete folder" }));

    await vi.waitFor(() => expect(fakeApi.folderDelete).toHaveBeenCalledWith("f1"));
    expect(await screen.findByText("All items (2)")).toBeInTheDocument();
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
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    await screen.findByText("prod-web-01");
    const names = screen.getAllByRole("button").map((button) => button.textContent ?? "");
    const host = names.findIndex((name) => name.startsWith("prod-web-01"));
    const login = names.findIndex((name) => name.startsWith("GitHub"));
    expect(host).toBeGreaterThanOrEqual(0);
    expect(host).toBeLessThan(login);
  });

  it("searches from the top bar and opens the type picker from New item", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByText("prod-web-01");

    fireEvent.change(screen.getByLabelText(/search the vault/i), { target: { value: "git" } });
    expect(screen.queryByText("prod-web-01")).not.toBeInTheDocument();
    expect(screen.getByText("GitHub")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /new item/i }));
    expect(await screen.findByRole("heading", { name: /create a vault item/i })).toBeInTheDocument();
  });

  it("offers credit cards in the type picker and opens the card form", async () => {
    fakeApi.itemList.mockResolvedValue(items);
    fakeApi.itemGet.mockResolvedValue(new Promise(() => {}));
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);
    await screen.findByText("prod-web-01");

    fireEvent.click(screen.getByRole("button", { name: /new item/i }));
    fireEvent.click(await screen.findByRole("button", { name: /add a credit card/i }));

    expect(await screen.findByRole("heading", { name: /new credit card/i })).toBeInTheDocument();
  });

  it("opens the card form from the File menu and saves a card", async () => {
    fakeApi.itemSave.mockResolvedValue("c9");
    await renderShell();
    act(() => menuHandler?.("new-card"));
    expect(await screen.findByRole("heading", { name: /new credit card/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "Travel Visa" } });
    fireEvent.change(screen.getByLabelText("Card number"), { target: { value: "4111111111111111" } });
    fireEvent.click(screen.getByRole("button", { name: /create credit card/i }));

    await vi.waitFor(() =>
      expect(fakeApi.itemSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ type: "card", name: "Travel Visa", number: "4111111111111111" }),
      ),
    );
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
    expect(screen.getByText("Credit cards (1)")).toBeInTheDocument();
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
    render(<VaultShell settings={settings} onLocked={vi.fn()} />);

    fireEvent.click(await screen.findByRole("button", { name: /^edit$/i }));
    expect(await screen.findByRole("heading", { name: /edit credit card/i })).toBeInTheDocument();
    expect(screen.getByLabelText("Card number")).toHaveValue("4111 1111 1111 1111");
    expect(screen.getByLabelText("Expiry")).toHaveValue("09/30");
  });

  it("opens settings in place of the list and goes back", async () => {
    await renderShell();
    fireEvent.click(screen.getByRole("button", { name: /^settings$/i }));

    expect(await screen.findByRole("heading", { name: /^security$/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/search the vault/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /back to vault/i }));
    expect(screen.getByLabelText(/search the vault/i)).toBeInTheDocument();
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
    expect(screen.getByText(/2 changes waiting to sync/i)).toBeInTheDocument();
  });
});
