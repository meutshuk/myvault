import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import type { IndexEntry } from "../../src/popup/ipc";
import { Detail } from "../../src/popup/screens/Detail";

const send = vi.fn();
vi.mock("../../src/popup/ipc", async (original) => ({
  ...(await original<typeof import("../../src/popup/ipc")>()),
  send: (message: unknown) => send(message),
}));
const copyText = vi.fn();
vi.mock("../../src/popup/clipboard", () => ({ copyText: (text: string) => copyText(text) }));

const entry = (over: Partial<IndexEntry>): IndexEntry => ({
  id: "i1", item_type: "login", name: "AWS Root Console", subtitle: null, username: "ops@acme.dev", urls: [],
  favorite: false, folder_id: null, has_totp: false, expiry: null, updated_at: "", ...over,
});

const VIEWS: Record<string, object> = {
  login: { type: "login", name: "AWS Root Console", username: "ops@acme.dev", password: "p4ss-w0rd!", urls: ["https://console.aws.amazon.com"], notes: "root account" },
  card: { type: "card", name: "Visa", cardholder_name: "Alex Rivera", number: "4111111111111111", exp_month: "8", exp_year: "2028", code: "123", pin: "", notes: "" },
  note: { type: "note", name: "Codes", content: "alpha\nbeta" },
  ssh_key: { type: "ssh_key", name: "deploy", key_type: "ed25519", public_key: "ssh-ed25519 AAAA", notes: "" },
};

function setup(over: Partial<IndexEntry>, handlers: Partial<{ onBack: () => void; onEdit: () => void; onDeleted: () => void }> = {}) {
  const type = over.item_type ?? "login";
  send.mockImplementation(async (message: { type: string }) => {
    if (message.type === "view") return VIEWS[type];
    if (message.type === "totp") return { code: "482910", period: 30, remaining_secs: 20 };
    return null;
  });
  const props = { onBack: vi.fn(), onEdit: vi.fn(), onDeleted: vi.fn(), ...handlers };
  render(<Detail entry={entry(over)} folderName="Production" {...props} />);
  return props;
}

beforeEach(() => {
  send.mockReset();
  copyText.mockReset().mockResolvedValue(true);
});

describe("Detail header", () => {
  it("shows the site's own picture next to the name, and the type icon without one", async () => {
    setup({ icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" });
    await screen.findByText("ops@acme.dev");
    expect(document.querySelector(".mv-itemhead img.mv-glyph-img")).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");
  });
});

describe("Detail", () => {
  it("shows a login with the password hidden until revealed", async () => {
    setup({});
    expect(await screen.findByText("ops@acme.dev")).toBeInTheDocument();
    expect(screen.getByText("Production")).toBeInTheDocument();
    expect(screen.queryByText("p4ss-w0rd!")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reveal password" }));
    expect(screen.getByText("p4ss-w0rd!")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(screen.queryByText("p4ss-w0rd!")).not.toBeInTheDocument();
    expect(screen.getByText("https://console.aws.amazon.com")).toBeInTheDocument();
    expect(screen.getByText("root account")).toBeInTheDocument();
  });

  it("copies the real value even while it is hidden", async () => {
    setup({});
    await screen.findByText("ops@acme.dev");
    fireEvent.click(screen.getByRole("button", { name: "Copy password" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("p4ss-w0rd!"));
  });

  it("shows a live one-time code", async () => {
    setup({ has_totp: true });
    expect(await screen.findByText("482 910")).toBeInTheDocument();
  });

  it("shows a card with only the last four digits until revealed", async () => {
    setup({ item_type: "card", name: "Visa" });
    expect(await screen.findByText("Alex Rivera")).toBeInTheDocument();
    expect(screen.getByText("•••• 1111")).toBeInTheDocument();
    expect(screen.queryByText("4111111111111111")).not.toBeInTheDocument();
    expect(screen.getByText("08/28")).toBeInTheDocument();
    expect(screen.queryByText("123")).not.toBeInTheDocument();
  });

  it("shows a note", async () => {
    setup({ item_type: "note", name: "Codes" });
    expect(await screen.findByText(/alpha/)).toBeInTheDocument();
  });

  it("never offers an SSH private key and does not offer Edit for SSH items", async () => {
    setup({ item_type: "ssh_key", name: "deploy" });
    expect(await screen.findByText("ssh-ed25519 AAAA")).toBeInTheDocument();
    expect(screen.getByText(/private key stays in the MyVault desktop app/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();
  });

  it("offers Autofill when the item fits the open tab, and not otherwise", async () => {
    send.mockImplementation(async (message: { type: string }) => (message.type === "view" ? VIEWS.login : message.type === "matches" ? [entry({})] : null));
    const { rerender } = render(<Detail entry={entry({})} folderName={null} tabUrl="https://console.aws.amazon.com/x" onBack={() => {}} onEdit={() => {}} onDeleted={() => {}} />);
    expect(await screen.findByRole("button", { name: /Autofill on console.aws.amazon.com/ })).toBeInTheDocument();
    send.mockImplementation(async (message: { type: string }) => (message.type === "view" ? VIEWS.login : message.type === "matches" ? [] : null));
    rerender(<Detail entry={entry({ id: "other" })} folderName={null} tabUrl="https://elsewhere.test/" onBack={() => {}} onEdit={() => {}} onDeleted={() => {}} />);
    await screen.findByText("ops@acme.dev");
    expect(screen.queryByRole("button", { name: /Autofill on/ })).not.toBeInTheDocument();
  });

  it("goes back and to edit", async () => {
    const props = setup({});
    await screen.findByText("ops@acme.dev");
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    expect(props.onEdit).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(props.onBack).toHaveBeenCalled();
  });

  it("asks before deleting, and cancel keeps the item", async () => {
    const props = setup({});
    await screen.findByText("ops@acme.dev");
    fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("removed on all your devices");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalledWith({ type: "remove", id: "i1" });
    expect(props.onDeleted).not.toHaveBeenCalled();
  });

  it("deletes after confirmation", async () => {
    const props = setup({});
    await screen.findByText("ops@acme.dev");
    fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(props.onDeleted).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith({ type: "remove", id: "i1" });
  });

  it("says so when the item cannot be opened", async () => {
    send.mockRejectedValue(new Error("x"));
    render(<Detail entry={entry({})} folderName={null} onBack={() => {}} onEdit={() => {}} onDeleted={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened");
  });
});
