import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";

import type { IndexEntry } from "../../src/popup/ipc";
import { visibleItems } from "../../src/popup/items";
import { Vault, VaultActions, type ListState } from "../../src/popup/screens/Vault";
import { ToastProvider } from "../../src/ui";

const send = vi.fn();
vi.mock("../../src/popup/ipc", async (original) => ({
  ...(await original<typeof import("../../src/popup/ipc")>()),
  send: (message: unknown) => send(message),
}));
let autofillResult: import("../../src/popup/activeTab").AutofillOutcome = { ok: true };
vi.mock("../../src/popup/activeTab", async (original) => ({
  ...(await original<typeof import("../../src/popup/activeTab")>()),
  autofillActiveTab: async (post: (m: unknown) => Promise<unknown>, itemId: string) => {
    await post({ type: "autofill_tab", itemId, tabId: 5 });
    return autofillResult;
  },
}));
const copyText = vi.fn();
vi.mock("../../src/popup/clipboard", () => ({ copyText: (text: string) => copyText(text) }));

const entry = (over: Partial<IndexEntry>): IndexEntry => ({
  id: "x", item_type: "login", name: "Item", subtitle: null, username: null, urls: [],
  favorite: false, folder_id: null, has_totp: false, expiry: null, updated_at: "", ...over,
});

const ITEMS = [
  entry({ id: "a", name: "Zulu", username: "zed@z.test", urls: ["https://zulu.test"], updated_at: "2026-03-04T10:00:00Z" }),
  entry({ id: "b", name: "Alpha", username: "al@a.test", urls: ["https://console.aws.amazon.com"], has_totp: true, updated_at: "2026-03-01T10:00:00Z" }),
  // Written by the server, with another way to say UTC.
  entry({ id: "c", name: "Corporate Visa", item_type: "card", subtitle: "•••• 4821 • Exp 08/28", updated_at: "2026-03-03T10:00:00.5+00:00" }),
  entry({ id: "d", name: "Mid", favorite: true, folder_id: "f1", updated_at: "2026-03-02T10:00:00Z" }),
  entry({ id: "h", name: "web-01", item_type: "ssh_host", subtitle: "deploy@web-01.test", updated_at: "2026-02-01T10:00:00Z" }),
  entry({ id: "f1", name: "Work", item_type: "folder" }),
];

type Props = Partial<React.ComponentProps<typeof Vault>>;

/** The list with the state its parent keeps for it. */
function Harness(props: Props) {
  const [list, setList] = useState<ListState>({ query: "", folderId: null });
  return (
    <ToastProvider>
      <Vault
        items={ITEMS}
        tabUrl={null}
        matches={[]}
        list={list}
        onList={(change) => setList((current) => ({ ...current, ...change }))}
        trashed={0}
        onOpen={() => {}}
        onNew={() => {}}
        onTrash={() => {}}
        {...props}
      />
    </ToastProvider>
  );
}

const names = () => screen.getAllByRole("listitem").map((row) => row.querySelector(".mv-row-title")!.textContent);
const search = (value: string) => fireEvent.change(screen.getByLabelText("Search the vault"), { target: { value } });

beforeEach(() => {
  localStorage.clear();
  autofillResult = { ok: true };
  send.mockReset();
  copyText.mockReset().mockResolvedValue(true);
  send.mockImplementation(async (message: { type: string; id?: string }) => {
    if (message.type === "view") return { username: "al@a.test", password: "s3cret-pass", number: "4111111111114821" };
    if (message.type === "totp") return { code: "482910", period: 30, remaining_secs: 20 };
    return null;
  });
});

describe("visibleItems", () => {
  const ids = (query: string, folder: string | null, sort: "updated" | "name" = "name") =>
    visibleItems(ITEMS, query, folder, sort).map((e) => e.id);

  it("sorts by the last edit, whoever wrote the time, or by name, and leaves folders out", () => {
    expect(ids("", null, "updated")).toEqual(["a", "c", "d", "b", "h"]);
    expect(ids("", null, "name")).toEqual(["b", "c", "d", "h", "a"]);
  });
  it("searches names, usernames, subtitles and addresses", () => {
    expect(ids("ZED@", null)).toEqual(["a"]);
    expect(ids("4821", null)).toEqual(["c"]);
    expect(ids("amazon", null)).toEqual(["b"]);
    expect(ids("nope", null)).toEqual([]);
  });
  it("filters by folder", () => {
    expect(ids("", "f1")).toEqual(["d"]);
  });
});

describe("the list", () => {
  it("counts the items, and opens one when clicked", () => {
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    expect(screen.getByRole("heading", { name: "All items 5" })).toBeInTheDocument();
    expect(screen.getByText("•••• 4821 • Exp 08/28")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Zulu/ }));
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("shows a login's own picture of its site, and a type icon for the rest", () => {
    const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const items = [entry({ id: "g", name: "GitHub", icon: image }), entry({ id: "n", name: "No picture" })];
    const { container } = render(<Harness items={items} />);
    expect(container.querySelectorAll("img.mv-glyph-img")).toHaveLength(1);
    expect(within(screen.getByRole("button", { name: /^GitHub/ })).getByRole("presentation", { hidden: true })).toHaveAttribute("src", image);
  });

  it("filters while typing, says when nothing matches, and can clear the search", () => {
    render(<Harness />);
    search("visa");
    expect(names()).toEqual(["Corporate Visa"]);
    search("zzz");
    expect(screen.getByText("Nothing matches “zzz”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(names()).toHaveLength(5);
  });

  it("filters by folder, and names the folder it shows", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Folder: All items" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Work" }));
    expect(screen.getByRole("heading", { name: "Work 1" })).toBeInTheDocument();
    expect(names()).toEqual(["Mid"]);
    expect(screen.getByRole("button", { name: "Folder: Work" })).toBeInTheDocument();
  });

  it("sorts by name when asked, and remembers it", () => {
    const { unmount } = render(<Harness />);
    expect(names()).toEqual(["Zulu", "Corporate Visa", "Mid", "Alpha", "web-01"]);
    fireEvent.click(screen.getByRole("button", { name: "Sort by: Last edited" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Name" }));
    expect(names()).toEqual(["Alpha", "Corporate Visa", "Mid", "web-01", "Zulu"]);
    unmount();
    render(<Harness />);
    expect(names()[0]).toBe("Alpha");
  });
});

describe("copying from the list", () => {
  it("fetches the one value when its button is pressed, and says what was copied", async () => {
    render(<Harness />);
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "view" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy password of Zulu" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("s3cret-pass"));
    expect(send).toHaveBeenCalledWith({ type: "view", id: "a" });
    expect(await screen.findByText("Password copied.")).toBeInTheDocument();
  });

  it("gives each kind of item its own button, and a host none", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Copy card number of Corporate Visa" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("4111111111114821"));
    // No username is saved on this one, so there is none to copy.
    expect(screen.queryByRole("button", { name: "Copy username of Mid" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Copy .*web-01/ })).not.toBeInTheDocument();
  });

  it("says when there is nothing to copy, and when it did not work", async () => {
    send.mockResolvedValue({ password: "" });
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Copy password of Zulu" }));
    expect(await screen.findByText("There is no password saved to copy.")).toBeInTheDocument();
    send.mockRejectedValue(new Error("locked"));
    fireEvent.click(screen.getByRole("button", { name: "Copy password of Zulu" }));
    expect(await screen.findByText("Couldn’t copy the password.")).toBeInTheDocument();
    expect(copyText).not.toHaveBeenCalled();
  });
});

describe("the login for the open page", () => {
  const shown = { tabUrl: "https://console.aws.amazon.com/home", matches: [ITEMS[1]!] };
  const card = () => screen.getByRole("region", { name: "For this site" });

  it("fills, copies, and shows the one-time code", async () => {
    render(<Harness {...shown} />);
    expect(within(card()).getByText("console.aws.amazon.com")).toBeInTheDocument();
    expect(await within(card()).findByText("482 910")).toBeInTheDocument();

    fireEvent.click(within(card()).getByRole("button", { name: "Fill Alpha" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "autofill_tab", itemId: "b", tabId: 5 }));

    fireEvent.click(within(card()).getByRole("button", { name: "Copy password of Alpha" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("s3cret-pass"));
    fireEvent.click(within(card()).getByRole("button", { name: "Copy username of Alpha" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("al@a.test"));
    fireEvent.click(within(card()).getByRole("button", { name: /482, 910/ }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("482910"));
  });

  it("says why when Fill could not reach the page, instead of just closing", async () => {
    autofillResult = { ok: false, reason: "unreachable" };
    render(<Harness {...shown} />);
    expect(within(card()).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(within(card()).getByRole("button", { name: "Fill Alpha" }));
    expect(await within(card()).findByRole("alert")).toHaveTextContent(/can't reach this page/i);
    // Trying again clears the message while it runs.
    autofillResult = { ok: true };
    fireEvent.click(within(card()).getByRole("button", { name: "Fill Alpha" }));
    await waitFor(() => expect(within(card()).queryByRole("alert")).not.toBeInTheDocument());
  });

  it("is not there without a match, and makes room for search results", () => {
    const { unmount } = render(<Harness tabUrl="https://other.test/" />);
    expect(screen.queryByRole("region", { name: "For this site" })).not.toBeInTheDocument();
    unmount();
    render(<Harness {...shown} />);
    search("zulu");
    expect(screen.queryByRole("region", { name: "For this site" })).not.toBeInTheDocument();
  });
});

describe("an empty vault", () => {
  it("starts with a first item, and says where import is", () => {
    const onNew = vi.fn();
    render(<Harness items={[]} onNew={onNew} />);
    expect(screen.getByRole("heading", { name: "Your vault is ready" })).toBeInTheDocument();
    expect(screen.getByText(/use Import in the MyVault desktop app/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add a login" }));
    fireEvent.click(screen.getByRole("button", { name: "Secure note" }));
    expect(onNew.mock.calls).toEqual([["login"], ["note"]]);
    expect(screen.queryByRole("button", { name: /trash/ })).not.toBeInTheDocument();
  });

  it("still reaches the trash when everything is in it", () => {
    const onTrash = vi.fn();
    render(<Harness items={[]} trashed={3} onTrash={onTrash} />);
    fireEvent.click(screen.getByRole("button", { name: "Open the trash (3)" }));
    expect(onTrash).toHaveBeenCalled();
  });
});

describe("the New menu", () => {
  it("offers the kinds that can be made here", () => {
    const onNew = vi.fn();
    render(<VaultActions onNew={onNew} onLock={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(screen.getAllByRole("menuitem").map((option) => option.textContent)).toEqual(["Login", "Credit card", "Secure note"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Credit card" }));
    expect(onNew).toHaveBeenCalledWith("card");
  });
});
