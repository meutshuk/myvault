import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import type { IndexEntry } from "../../src/popup/ipc";
import { visibleItems } from "../../src/popup/items";
import { Vault } from "../../src/popup/screens/Vault";

const send = vi.fn();
vi.mock("../../src/popup/ipc", async (original) => ({
  ...(await original<typeof import("../../src/popup/ipc")>()),
  send: (message: unknown) => send(message),
}));
const tab = vi.fn();
let autofillResult: import("../../src/popup/activeTab").AutofillOutcome = { ok: true };
vi.mock("../../src/popup/activeTab", async (original) => ({
  ...(await original<typeof import("../../src/popup/activeTab")>()),
  activeTabUrl: () => tab(),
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
  entry({ id: "a", name: "Zulu", username: "zed@z.test", urls: ["https://zulu.test"] }),
  entry({ id: "b", name: "Alpha", username: "al@a.test", urls: ["https://console.aws.amazon.com"], has_totp: true }),
  entry({ id: "c", name: "Corporate Visa", item_type: "card", subtitle: "•••• 4821 • Exp 08/28" }),
  entry({ id: "d", name: "Mid", favorite: true, folder_id: "f1" }),
  entry({ id: "f1", name: "Work", item_type: "folder" }),
];

beforeEach(() => {
  autofillResult = { ok: true };
  send.mockReset();
  tab.mockReset();
  copyText.mockReset().mockResolvedValue(true);
  tab.mockResolvedValue(null);
  send.mockImplementation(async (message: { type: string; id?: string }) => {
    if (message.type === "matches") return [ITEMS[1]];
    if (message.type === "view") return { username: "al@a.test", password: "s3cret-pass" };
    if (message.type === "totp") return { code: "482910", period: 30, remaining_secs: 20 };
    return null;
  });
});

describe("visibleItems", () => {
  it("puts favourites first, then sorts by name, and leaves folders out", () => {
    expect(visibleItems(ITEMS, "", null).map((e) => e.name)).toEqual(["Mid", "Alpha", "Corporate Visa", "Zulu"]);
  });
  it("searches names, usernames, subtitles and addresses", () => {
    expect(visibleItems(ITEMS, "ZED@", null).map((e) => e.id)).toEqual(["a"]);
    expect(visibleItems(ITEMS, "4821", null).map((e) => e.id)).toEqual(["c"]);
    expect(visibleItems(ITEMS, "amazon", null).map((e) => e.id)).toEqual(["b"]);
    expect(visibleItems(ITEMS, "nope", null)).toEqual([]);
  });
  it("filters by folder", () => {
    expect(visibleItems(ITEMS, "", "f1").map((e) => e.id)).toEqual(["d"]);
  });
});

describe("Vault screen", () => {
  it("lists items with a count, and opens one when clicked", () => {
    const onOpen = vi.fn();
    render(<Vault items={ITEMS} onOpen={onOpen} />);
    expect(screen.getByText("All items (4)")).toBeInTheDocument();
    expect(screen.getByText("•••• 4821 • Exp 08/28")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Zulu/ }));
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("shows a login's own picture of its site in the list, and a type icon for the rest", () => {
    const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const items = [entry({ id: "g", name: "GitHub", icon: image }), entry({ id: "n", name: "No picture" })];
    const { container } = render(<Vault items={items} onOpen={() => {}} />);
    const pictures = container.querySelectorAll("img.mv-glyph-img");
    expect(pictures).toHaveLength(1);
    expect(within(screen.getByRole("button", { name: /GitHub/ })).getByRole("presentation", { hidden: true })).toHaveAttribute("src", image);
  });

  it("filters while typing and says when nothing matches", () => {
    render(<Vault items={ITEMS} onOpen={() => {}} />);
    fireEvent.change(screen.getByLabelText("Search the vault"), { target: { value: "visa" } });
    expect(screen.getByText("1 of 4")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search the vault"), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches.")).toBeInTheDocument();
  });

  it("filters by folder", () => {
    render(<Vault items={ITEMS} onOpen={() => {}} />);
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "f1" } });
    expect(screen.getByRole("button", { name: /Mid/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Zulu/ })).not.toBeInTheDocument();
  });

  it("invites the first item when the vault is empty", () => {
    render(<Vault items={[]} onOpen={() => {}} />);
    expect(screen.getByText(/vault is empty/i)).toBeInTheDocument();
  });

  it("shows the login for the current tab, with copy buttons and a live code", async () => {
    tab.mockResolvedValue("https://console.aws.amazon.com/home");
    render(<Vault items={ITEMS} onOpen={() => {}} />);
    const section = await screen.findByRole("region", { name: "Current site match" });
    expect(within(section).getByText("console.aws.amazon.com")).toBeInTheDocument();
    expect(await within(section).findByText("482 910")).toBeInTheDocument();

    fireEvent.click(within(section).getByRole("button", { name: "Autofill" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "autofill_tab", itemId: "b", tabId: 5 }));

    fireEvent.click(within(section).getByRole("button", { name: "Copy password of Alpha" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("s3cret-pass"));
    expect(await within(section).findByText("Copied")).toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Copy username of Alpha" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("al@a.test"));
  });

  it("says why when Autofill could not reach the page, instead of just closing", async () => {
    tab.mockResolvedValue("https://console.aws.amazon.com/home");
    autofillResult = { ok: false, reason: "unreachable" };
    render(<Vault items={ITEMS} onOpen={() => {}} />);
    const section = await screen.findByRole("region", { name: "Current site match" });
    expect(within(section).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(within(section).getByRole("button", { name: "Autofill" }));
    expect(await within(section).findByRole("alert")).toHaveTextContent(/can't reach this page/i);
    // Trying again clears the message while it runs.
    autofillResult = { ok: true };
    fireEvent.click(within(section).getByRole("button", { name: "Autofill" }));
    await waitFor(() => expect(within(section).queryByRole("alert")).not.toBeInTheDocument());
  });

  it("shows no current-tab card on a page with no login, or a non-web page", async () => {
    send.mockImplementation(async (message: { type: string }) => (message.type === "matches" ? [] : null));
    tab.mockResolvedValue("https://other.test/");
    render(<Vault items={ITEMS} onOpen={() => {}} />);
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Current site match" })).not.toBeInTheDocument();
  });
});
