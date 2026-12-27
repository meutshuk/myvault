import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { fakeBrowser } from "wxt/testing/fake-browser";

import { Home } from "../../src/popup/Home";
import type { IndexEntry, Status, TrashEntry } from "../../src/popup/ipc";

const send = vi.fn();
vi.mock("../../src/popup/ipc", async (original) => ({
  ...(await original<typeof import("../../src/popup/ipc")>()),
  send: (message: unknown) => send(message),
}));
vi.mock("../../src/popup/activeTab", async (original) => ({
  ...(await original<typeof import("../../src/popup/activeTab")>()),
  activeTabUrl: async () => "https://shop.test/login",
  suggestedSiteName: async () => "Shop",
}));

const entry = (over: Partial<IndexEntry>): IndexEntry => ({
  id: "x", item_type: "login", name: "Item", subtitle: null, username: null, urls: [],
  favorite: false, folder_id: null, has_totp: false, expiry: null, updated_at: "2026-03-01T10:00:00Z", ...over,
});

const status: Status = { state: "unlocked", email: "me@x.test", sync: { syncing: false, lastSyncedAt: null, pending: 0, offline: false } };

/** What the background holds; the messages below change it as the real one does. */
let vault: IndexEntry[];
let bin: TrashEntry[];
let usedBy: string[];

beforeEach(() => {
  localStorage.clear();
  fakeBrowser.runtime.getManifest = (() => ({ version: "0.1.0" })) as never;
  vault = [
    entry({ id: "a", name: "Shop", username: "al" }),
    entry({ id: "k", name: "Deploy key", item_type: "ssh_key", updated_at: "2026-02-01T10:00:00Z" }),
  ];
  bin = [];
  usedBy = [];
  send.mockReset().mockImplementation(async (message: { type: string; id?: string; fields?: { name: string } }) => {
    switch (message.type) {
      case "list": return [...vault];
      case "trash_list": return [...bin];
      case "matches": return vault.filter((item) => item.id === "a");
      case "used_by": return usedBy;
      case "view": {
        const found = vault.find((item) => item.id === message.id)!;
        return { type: found.item_type, name: found.name, username: found.username ?? "", password: "p", urls: [], notes: "" };
      }
      case "trash": {
        const gone = vault.find((item) => item.id === message.id)!;
        vault = vault.filter((item) => item !== gone);
        bin = [...bin, { ...gone, trashed_at: 1, days_left: 30 }];
        return null;
      }
      case "restore": {
        const back = bin.find((item) => item.id === message.id)!;
        bin = bin.filter((item) => item !== back);
        vault = [...vault, back];
        return null;
      }
      case "remove_forever":
        bin = bin.filter((item) => item.id !== message.id);
        return null;
      case "trash_empty":
        bin = [];
        return null;
      case "create":
        vault = [...vault, entry({ id: "new", name: message.fields!.name })];
        return { id: "new" };
      case "get_settings":
        return { autoLockMinutes: 15, lockOnSystemLock: true, matchMode: "base_domain", offerToSave: true, neverSave: [] };
      default: return null;
    }
  });
});

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const heading = (name: string) => screen.findByRole("heading", { name });
const count = (type: string) => send.mock.calls.filter(([message]) => message.type === type).length;

async function openPopup() {
  render(<Home status={status} onChange={() => {}} />);
  await heading(`All items ${vault.length}`);
}
async function openItem(name: string) {
  fireEvent.click(within(screen.getByRole("region", { name: "Vault items" })).getByRole("button", { name: new RegExp(`^${name}`) }));
  await screen.findByRole("heading", { name, level: 1 });
}
async function trashIt() {
  press("More actions");
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
}

describe("moving around", () => {
  it("finds the list as it was after looking at an item", async () => {
    await openPopup();
    fireEvent.change(screen.getByLabelText("Search the vault"), { target: { value: "deploy" } });
    await openItem("Deploy key");
    press("Back");
    expect(screen.getByLabelText("Search the vault")).toHaveValue("deploy");
  });

  it("offers to fill the open page from a login that is for it, and only from that one", async () => {
    await openPopup();
    await openItem("Shop");
    expect(await screen.findByRole("button", { name: "Fill on shop.test" })).toBeInTheDocument();
    press("Back");
    await openItem("Deploy key");
    expect(screen.queryByRole("button", { name: /^Fill/ })).not.toBeInTheDocument();
  });

  it("shows a new login once it is saved", async () => {
    await openPopup();
    press("New");
    fireEvent.click(screen.getByRole("menuitem", { name: "Login" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Shop"));
    expect(screen.getByLabelText("Website 1")).toHaveValue("https://shop.test/login");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Second shop" } });
    press("Save");
    expect(await heading("Second shop")).toBeInTheDocument();
    expect(screen.getByText("Second shop added.")).toBeInTheDocument();
  });

  it("says the list could not be opened, never that the vault is empty", async () => {
    send.mockRejectedValue(new Error("x"));
    render(<Home status={status} onChange={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Your items are safe");
    expect(screen.queryByText("Your vault is ready")).not.toBeInTheDocument();
    send.mockImplementation(async (message: { type: string }) => (message.type === "list" ? vault : message.type === "sync_status" ? null : []));
    press("Try again");
    expect(await heading("All items 2")).toBeInTheDocument();
  });
});

describe("unsaved changes", () => {
  async function editShop() {
    await openPopup();
    await openItem("Shop");
    press("Edit");
    fireEvent.change(await screen.findByLabelText("Email or username"), { target: { value: "alex" } });
  }

  it("leaves at once when nothing was changed", async () => {
    await openPopup();
    await openItem("Shop");
    press("Edit");
    await screen.findByLabelText("Email or username");
    press("Cancel");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(await heading("Shop")).toBeInTheDocument();
  });

  it("asks first, and can go on editing", async () => {
    await editShop();
    press("Cancel");
    expect(screen.getByRole("alertdialog", { name: "Save your changes to Shop?" })).toBeInTheDocument();
    press("Keep editing");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Email or username")).toHaveValue("alex");
  });

  it("can throw them away", async () => {
    await editShop();
    fireEvent.keyDown(screen.getByLabelText("Email or username"), { key: "Escape" });
    press("Discard");
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(count("update")).toBe(0);
  });

  it("can save them", async () => {
    await editShop();
    press("Cancel");
    press("Save changes");
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "update", id: "a", edit: expect.objectContaining({ username: "alex" }) }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("stays in the editor when saving fails, with the reason", async () => {
    await editShop();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " " } });
    press("Cancel");
    expect(screen.getByRole("alertdialog", { name: "Save your changes?" })).toBeInTheDocument();
    press("Save changes");
    expect(await screen.findByRole("alert")).toHaveTextContent("Give this item a name");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Email or username")).toHaveValue("alex");
  });
});

describe("the trash", () => {
  it("moves an item there without a question, and Undo brings it back", async () => {
    await openPopup();
    await openItem("Shop");
    await trashIt();
    expect(await heading("All items 1")).toBeInTheDocument();
    expect(screen.getByText("Shop moved to Trash.")).toBeInTheDocument();
    press("Undo");
    expect(await screen.findByRole("heading", { name: "Shop", level: 1 })).toBeInTheDocument();
    expect(bin).toEqual([]);
  });

  it("asks first when SSH hosts use it, and names them", async () => {
    usedBy = ["web-01"];
    await openPopup();
    await openItem("Deploy key");
    await trashIt();
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Used by web-01. It can’t connect while this key is in the trash.");
    expect(count("trash")).toBe(0);
    press("Move to trash");
    expect(await heading("All items 1")).toBeInTheDocument();
  });

  it("does not put it there when it is not known who uses it", async () => {
    const answer = send.getMockImplementation()!;
    await openPopup();
    await openItem("Deploy key");
    send.mockImplementation(async (message: { type: string }) => (message.type === "used_by" ? Promise.reject(new Error("x")) : answer(message)));
    await trashIt();
    expect(await screen.findByText("Couldn’t move Deploy key to the trash.")).toBeInTheDocument();
    expect(count("trash")).toBe(0);
  });

  async function openTrash() {
    bin = [
      { ...entry({ id: "t1", name: "Trial" }), trashed_at: 2, days_left: 28 },
      { ...entry({ id: "t2", name: "Old gym" }), trashed_at: 1, days_left: 1 },
    ];
    await openPopup();
    press("Settings");
    fireEvent.click(await screen.findByRole("button", { name: /Trash.*2/ }));
  }

  it("lists what is in it, soonest to go first, and restores one", async () => {
    await openTrash();
    expect(screen.getAllByRole("listitem").map((row) => row.querySelector(".mv-row-text")!.textContent)).toEqual([
      expect.stringMatching(/^Old gym1 day left/),
      expect.stringMatching(/^Trial28 days left/),
    ]);
    press("Restore Trial");
    expect(await screen.findByText("Trial restored.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Trial")).not.toBeInTheDocument());
    press("Vault");
    expect(await heading("All items 3")).toBeInTheDocument();
  });

  it("asks before deleting for good, one or all", async () => {
    await openTrash();
    press("Delete Trial forever");
    press("Cancel");
    expect(count("remove_forever")).toBe(0);
    press("Delete Trial forever");
    press("Delete forever");
    expect(await screen.findByText("Trial deleted.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    press("Empty trash");
    expect(screen.getByRole("alertdialog")).toHaveTextContent("1 item is removed from all your devices.");
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Empty trash" }));
    expect(await heading("The trash is empty")).toBeInTheDocument();
  });
});
