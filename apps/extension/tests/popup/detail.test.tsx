import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Mock } from "vitest";
import { browser } from "wxt/browser";

import type { IndexEntry } from "../../src/popup/ipc";
import { Detail } from "../../src/popup/screens/Detail";
import { describeWebsite } from "../../src/popup/website";
import { ToastProvider } from "../../src/ui";

const send = vi.fn();
vi.mock("../../src/popup/ipc", async (original) => ({
  ...(await original<typeof import("../../src/popup/ipc")>()),
  send: (message: unknown) => send(message),
}));
const copyText = vi.fn();
vi.mock("../../src/popup/clipboard", () => ({ copyText: (text: string) => copyText(text) }));

const entry = (over: Partial<IndexEntry>): IndexEntry => ({
  id: "i1", item_type: "login", name: "AWS Root Console", subtitle: null, username: "ops@acme.dev", urls: [],
  favorite: false, folder_id: null, has_totp: false, expiry: null, updated_at: "2026-12-03T10:00:00Z", ...over,
});

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const VIEWS: Record<string, object> = {
  login: {
    type: "login", name: "AWS Root Console", username: "ops@acme.dev", password: "p4ss-w0rd!", notes: "root account",
    urls: ["https://console.aws.amazon.com", "http://old.aws.test/login", "androidapp://com.amazon.aws"],
    password_history: [{ changed_at: 1_790_000_000 }, { changed_at: 1_780_000_000 }],
  },
  card: { type: "card", name: "Visa", cardholder_name: "Alex Rivera", number: "4111111111111111", exp_month: "8", exp_year: "2028", code: "123", pin: "", notes: "" },
  note: { type: "note", name: "Codes", content: "alpha\nbeta" },
  ssh_key: { type: "ssh_key", name: "deploy", key_type: "ed25519", public_key: "ssh-ed25519 AAAA", notes: "" },
  ssh_host: { type: "ssh_host", name: "web-01", hostname: "web-01.test", port: 2222, username: "deploy", notes: "" },
};

let usedBy: string[] = [];

function setup(over: Partial<IndexEntry> = {}, props: Partial<React.ComponentProps<typeof Detail>> = {}) {
  const type = over.item_type ?? "login";
  send.mockImplementation(async (message: { type: string; changedAt?: number }) => {
    if (message.type === "view") return VIEWS[type];
    if (message.type === "used_by") return usedBy;
    if (message.type === "old_password") return { password: `old-${message.changedAt}` };
    if (message.type === "totp") return { code: "482910", period: 30, remaining_secs: 20 };
    return null;
  });
  const handlers = { onBack: vi.fn(), onEdit: vi.fn(), onTrash: vi.fn(), onChanged: vi.fn() };
  render(
    <ToastProvider>
      <Detail entry={entry(over)} folderName="Production" {...handlers} {...props} />
    </ToastProvider>,
  );
  return handlers;
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  usedBy = [];
  send.mockReset();
  copyText.mockReset().mockResolvedValue(true);
});
afterEach(() => vi.restoreAllMocks());

describe("Detail", () => {
  it("heads the item with its picture, kind, folder and name", async () => {
    setup({ icon: PNG });
    await screen.findByText("ops@acme.dev");
    expect(screen.getByRole("heading", { name: "AWS Root Console" })).toBeInTheDocument();
    expect(screen.getByText("Login")).toBeInTheDocument();
    expect(screen.getByText("Production")).toBeInTheDocument();
    expect(document.querySelector(".mv-itemhead img.mv-glyph-img")).toHaveAttribute("src", PNG);
    expect(screen.getByText("Edited 3 Dec 2026")).toBeInTheDocument();
  });

  it("keeps the password hidden until it is shown", async () => {
    setup();
    await screen.findByText("ops@acme.dev");
    // Its digits and symbols are coloured, so the text is in pieces.
    expect(document.body.textContent).not.toContain("p4ss-w0rd!");
    press("Show password");
    expect(document.body.textContent).toContain("p4ss-w0rd!");
    press("Hide password");
    expect(document.body.textContent).not.toContain("p4ss-w0rd!");
    expect(screen.getByText("root account")).toBeInTheDocument();
  });

  it("copies the real value even while it is hidden, and says so", async () => {
    setup();
    await screen.findByText("ops@acme.dev");
    press("Copy password");
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("p4ss-w0rd!"));
    expect(await screen.findByText("Password copied.")).toBeInTheDocument();
  });

  it("shows a live one-time code", async () => {
    setup({ has_totp: true });
    expect(await screen.findByText("482 910")).toBeInTheDocument();
    press("Copy one-time code");
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("482910"));
  });

  it("shows a card with only the last four digits until it is shown", async () => {
    setup({ item_type: "card", name: "Visa" });
    expect(await screen.findByText("Alex Rivera")).toBeInTheDocument();
    expect(screen.getByText("•••• 1111")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("4111111111111111");
    expect(screen.getByText("08/28")).toBeInTheDocument();
    expect(screen.queryByText("123")).not.toBeInTheDocument();
  });

  it("shows a note", async () => {
    setup({ item_type: "note", name: "Codes" });
    expect(await screen.findByText(/alpha/)).toBeInTheDocument();
  });

  it("never offers an SSH private key, and no Edit for SSH items", async () => {
    usedBy = ["web-01", "db-primary"];
    setup({ item_type: "ssh_key", name: "deploy" });
    expect(await screen.findByText("ssh-ed25519 AAAA")).toBeInTheDocument();
    expect(screen.getByText(/private key stays in the MyVault desktop app/)).toBeInTheDocument();
    expect(await screen.findByText("web-01 and db-primary")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("shows an SSH host", async () => {
    setup({ item_type: "ssh_host", name: "web-01" });
    expect(await screen.findByText("web-01.test:2222")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("offers to fill the open page only when it is given one", async () => {
    setup({}, { fillsUrl: "https://console.aws.amazon.com/x" });
    expect(await screen.findByRole("button", { name: "Fill on console.aws.amazon.com" })).toBeInTheDocument();
  });

  it("has no Fill button for another page", async () => {
    setup();
    await screen.findByText("ops@acme.dev");
    expect(screen.queryByRole("button", { name: /^Fill on/ })).not.toBeInTheDocument();
  });

  it("goes back, to edit, and to the trash", async () => {
    const handlers = setup();
    await screen.findByText("ops@acme.dev");
    press("Edit");
    expect(handlers.onEdit).toHaveBeenCalled();
    press("Back");
    expect(handlers.onBack).toHaveBeenCalled();
    press("More actions");
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    expect(handlers.onTrash).toHaveBeenCalled();
  });

  it("marks and unmarks a favorite without touching anything else", async () => {
    const { onChanged } = setup();
    await screen.findByText("ops@acme.dev");
    press("Add to favorites");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith({ type: "update", id: "i1", edit: { favorite: true } });
  });

  it("says so when the item cannot be opened", async () => {
    send.mockRejectedValue(new Error("x"));
    render(<Detail entry={entry({})} folderName={null} onBack={() => {}} onEdit={() => {}} onTrash={() => {}} onChanged={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened");
  });
});

describe("websites", () => {
  const openTab = () => (vi.spyOn(browser.tabs, "create") as unknown as Mock).mockResolvedValue({});

  it("lists every one, and opens the one asked for in a new tab", async () => {
    const create = openTab();
    setup();
    const card = await screen.findByRole("region", { name: "Websites" });
    expect(within(card).getByText("console.aws.amazon.com")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Open http://old.aws.test/login" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith({ url: "http://old.aws.test/login" }));
  });

  it("marks an unprotected address, and has no Open for an Android app", async () => {
    openTab();
    setup();
    const card = await screen.findByRole("region", { name: "Websites" });
    expect(within(card).getAllByText("Not protected")).toHaveLength(1);
    expect(within(card).getByText("com.amazon.aws")).toBeInTheDocument();
    expect(within(card).getByText("Android app")).toBeInTheDocument();
    expect(within(card).getAllByRole("button", { name: /^Open/ })).toHaveLength(2);
  });

  it("opens only plain web addresses", () => {
    expect(describeWebsite("shop.test/login")).toMatchObject({ text: "shop.test/login", url: "https://shop.test/login", insecure: false });
    for (const saved of ["javascript:alert(1)", "file:///etc/passwd", "chrome://settings", "https://user:pw@shop.test/", "not an address", ""]) {
      expect(describeWebsite(saved).url).toBeNull();
    }
  });
});

describe("password history", () => {
  const history = () => screen.findByRole("region", { name: "Password history" });

  it("shows only dates until a password is asked for, one at a time", async () => {
    setup();
    const card = await history();
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "old_password" }));
    const [first, second] = within(card).getAllByRole("button", { name: /^Show the password used until/ });
    fireEvent.click(first!);
    await waitFor(() => expect(card.textContent).toContain("old-1790000000"));
    fireEvent.click(second!);
    await waitFor(() => expect(card.textContent).toContain("old-1780000000"));
    expect(card.textContent).not.toContain("old-1790000000");
  });

  it("copies an old password without showing it", async () => {
    setup();
    const card = await history();
    fireEvent.click(within(card).getAllByRole("button", { name: /^Copy the password used until/ })[0]!);
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("old-1790000000"));
    expect(card.textContent).not.toContain("old-1790000000");
  });

  it("asks before clearing it", async () => {
    const { onChanged } = setup();
    fireEvent.click(within(await history()).getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("This can’t be undone");
    press("Cancel");
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "old_passwords_clear" }));
    fireEvent.click(within(await history()).getByRole("button", { name: "Clear" }));
    press("Clear history");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith({ type: "old_passwords_clear", id: "i1" });
  });

  it("is not there for a login that never changed", async () => {
    send.mockResolvedValue({ type: "login", username: "new@acme.dev", password: "p", urls: [], notes: "", password_history: [] });
    render(<Detail entry={entry({})} folderName={null} onBack={() => {}} onEdit={() => {}} onTrash={() => {}} onChanged={() => {}} />);
    await screen.findByText("new@acme.dev");
    expect(screen.queryByRole("region", { name: "Password history" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Website/ })).not.toBeInTheDocument();
  });
});
