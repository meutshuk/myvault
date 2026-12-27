import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { siteNameFor } from "../../src/background/siteName";
import { IpcError } from "../../src/popup/ipc";
import { splitExpiry, strengthLabel } from "../../src/popup/items";
import { Editor } from "../../src/popup/screens/Editor";
import { EditorContext } from "../../src/popup/unsaved";

const send = vi.fn();
vi.mock("../../src/popup/ipc", async (original) => ({
  ...(await original<typeof import("../../src/popup/ipc")>()),
  send: (message: unknown) => send(message),
}));

const suggest = vi.fn();
vi.mock("../../src/popup/activeTab", async (original) => ({
  ...(await original<typeof import("../../src/popup/activeTab")>()),
  suggestedSiteName: (url: string) => suggest(url),
}));

const folders = [{ id: "f1", name: "Work", item_type: "folder" }] as never[];

function setup(props: Partial<React.ComponentProps<typeof Editor>> = {}) {
  const handlers = { onCancel: vi.fn(), onSaved: vi.fn() };
  render(<Editor id={null} kind="login" folders={folders} tabUrl={null} {...handlers} {...props} />);
  return handlers;
}

beforeEach(() => {
  suggest.mockReset().mockImplementation(async (url: string) => siteNameFor(url));
  send.mockReset();
  send.mockImplementation(async (message: { type: string }) => {
    switch (message.type) {
      case "create": return { id: "new-id" };
      case "check_totp": return { secret: "JBSWY3DPEHPK3PXP" };
      case "generate_password": return { password: "G3n#rated-Pa55word!" };
      case "password_strength": return { bits: 90 };
      default: return null;
    }
  });
});

describe("helpers", () => {
  it("reads expiry in common forms", () => {
    expect(splitExpiry("08 / 28")).toEqual({ exp_month: "08", exp_year: "28" });
    expect(splitExpiry("0828")).toEqual({ exp_month: "08", exp_year: "28" });
    expect(splitExpiry("8/2028")).toEqual({ exp_month: "8", exp_year: "2028" });
  });
  it("labels strength", () => {
    expect([30, 50, 70, 100].map(strengthLabel)).toEqual(["Weak", "Fair", "Good", "Strong"]);
  });
});

describe("naming a new login after the open site", () => {
  it("starts with the plain domain, not the address", () => {
    setup({ prefillUrl: "https://accounts.google.com/v3/signin/identifier?flow=x", tabUrl: null });
    expect(screen.getByLabelText("Name")).toHaveValue("google.com");
  });

  it("switches to what the page calls itself once it answers", async () => {
    suggest.mockResolvedValue("GitHub");
    setup({ prefillUrl: "https://github.com/login", tabUrl: null });
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("GitHub"));
  });

  it("leaves a name the person typed while the page was still answering", async () => {
    let answer!: (name: string) => void;
    suggest.mockReturnValue(new Promise<string>((resolve) => (answer = resolve)));
    setup({ prefillUrl: "https://github.com/login", tabUrl: null });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "My work GitHub" } });
    answer("GitHub");
    await Promise.resolve();
    expect(screen.getByLabelText("Name")).toHaveValue("My work GitHub");
  });

  it("looks nothing up for a login that has no site", () => {
    setup({ prefillUrl: undefined });
    expect(suggest).not.toHaveBeenCalled();
  });
});

describe("new login", () => {
  it("starts from the site, generates a password, and saves everything", async () => {
    const { onSaved } = setup({ prefillUrl: "https://www.github.com/login", tabUrl: "https://www.github.com/login" });
    expect(screen.getByLabelText("Name")).toHaveValue("github.com");
    expect(screen.getByLabelText("Website 1")).toHaveValue("https://www.github.com/login");

    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "alex" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate password" }));
    await waitFor(() => expect(screen.getByLabelText("Password")).toHaveValue("G3n#rated-Pa55word!"));
    expect(await screen.findByText("Strength: Strong")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("2FA secret key or otpauth:// link"), { target: { value: "jbsw y3dp ehpk 3pxp" } });
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "f1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("new-id", "github.com"));
    expect(send).toHaveBeenCalledWith({
      type: "create",
      fields: {
        type: "login", name: "github.com", folder_id: "f1", username: "alex", password: "G3n#rated-Pa55word!",
        urls: ["https://www.github.com/login"], notes: "", totp: "JBSWY3DPEHPK3PXP",
      },
    });
  });

  it("needs a name and does not call the vault without one", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Give this item a name");
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "create" }));
  });

  it("shows the reason when the one-time secret is wrong", async () => {
    send.mockImplementation(async (message: { type: string }) => {
      if (message.type === "check_totp") throw new IpcError("invalid_totp");
      return null;
    });
    setup();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Site" } });
    fireEvent.change(screen.getByLabelText("2FA secret key or otpauth:// link"), { target: { value: "bad!" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't a valid one-time secret");
  });

  it("cancels without saving, by the button or by Escape", () => {
    const { onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    // `fireEvent` answers false when the default was prevented: the browser would close the popup.
    expect(fireEvent.keyDown(screen.getByLabelText("Name"), { key: "Escape" })).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "create" }));
  });
});

describe("new card and note", () => {
  it("saves a card with the expiry split", async () => {
    setup({ kind: "card" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Visa" } });
    fireEvent.change(screen.getByLabelText("Cardholder name"), { target: { value: "Alex" } });
    fireEvent.change(screen.getByLabelText("Card number"), { target: { value: "4111 1111 1111 1111" } });
    fireEvent.change(screen.getByLabelText("Expiry"), { target: { value: "08 / 28" } });
    fireEvent.change(screen.getByLabelText("CVV"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        type: "create",
        fields: {
          type: "card", name: "Visa", folder_id: null, cardholder_name: "Alex", number: "4111 1111 1111 1111",
          exp_month: "08", exp_year: "28", code: "123", notes: "",
        },
      }),
    );
  });

  it("saves a note", async () => {
    setup({ kind: "note" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Codes" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "a\nb" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({ type: "create", fields: { type: "note", name: "Codes", folder_id: null, content: "a\nb" } }),
    );
  });

  it("shows what the vault says when it refuses the details", async () => {
    send.mockImplementation(async (message: { type: string }) => {
      if (message.type === "create") throw new IpcError("invalid_item");
      return null;
    });
    setup({ kind: "note" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("aren't valid");
  });
});

describe("editing", () => {
  const LOGIN = {
    type: "login", name: "AWS", folder_id: "f1", username: "ops", password: "old-pass",
    urls: ["https://aws.test", "https://signin.aws.test"], notes: "n", totp: "JBSWY3DPEHPK3PXP",
  };

  it("fills the form from the item and sends only editable fields, keeping extra addresses", async () => {
    send.mockImplementation(async (message: { type: string }) => (message.type === "view" ? LOGIN : message.type === "check_totp" ? { secret: "JBSWY3DPEHPK3PXP" } : null));
    const { onSaved } = setup({ id: "i1" });
    expect(await screen.findByDisplayValue("AWS")).toBeInTheDocument();
    expect(screen.getByLabelText("Folder")).toHaveValue("f1");
    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "ops2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("i1", "AWS"));

    const update = send.mock.calls.map((c) => c[0]).find((m) => m.type === "update");
    expect(update.id).toBe("i1");
    expect(update.edit).not.toHaveProperty("type");
    expect(update.edit).toMatchObject({ username: "ops2", password: "old-pass", urls: ["https://aws.test", "https://signin.aws.test"], folder_id: "f1" });
  });

  async function openLogin(tabUrl: string | null = null) {
    send.mockImplementation(async (message: { type: string }) => (message.type === "view" ? LOGIN : message.type === "check_totp" ? { secret: "JBSWY3DPEHPK3PXP" } : null));
    const handlers = setup({ id: "i1", tabUrl });
    await screen.findByDisplayValue("AWS");
    return handlers;
  }
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const websites = () => screen.getAllByLabelText(/^Website \d/).map((input) => (input as HTMLInputElement).value);
  async function savedUrls() {
    press("Save");
    await waitFor(() => expect(send.mock.calls.some((c) => c[0].type === "update")).toBe(true));
    return send.mock.calls.map((c) => c[0]).find((m) => m.type === "update").edit.urls;
  }

  it("adds, changes and removes websites, and leaves blank lines out", async () => {
    await openLogin();
    expect(websites()).toEqual(["https://aws.test", "https://signin.aws.test"]);
    press("Add website");
    expect(screen.getByLabelText("Website 3")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Website 3"), { target: { value: " https://third.test " } });
    press("Add website");
    press("Remove website 1");
    expect(websites()).toEqual(["https://signin.aws.test", " https://third.test ", ""]);
    expect(await savedUrls()).toEqual(["https://signin.aws.test", "https://third.test"]);
  });

  it("keeps a line to type in when the last website is removed", async () => {
    await openLogin();
    press("Remove website 2");
    press("Remove website 1");
    expect(websites()).toEqual([""]);
    expect(await savedUrls()).toEqual([]);
  });

  it("offers the open page once, in the blank line if there is one", async () => {
    await openLogin("https://eu.aws.test/home");
    press("Add website");
    press("Add eu.aws.test");
    expect(websites()).toEqual(["https://aws.test", "https://signin.aws.test", "https://eu.aws.test/home"]);
    expect(screen.queryByRole("button", { name: "Add eu.aws.test" })).not.toBeInTheDocument();
  });

  it("does not offer the open page when its site is in the list already", async () => {
    await openLogin("https://signin.aws.test/other/page");
    expect(screen.queryByRole("button", { name: "Add signin.aws.test" })).not.toBeInTheDocument();
  });

  it("says so when the item cannot be opened, and still lets the person leave", async () => {
    send.mockRejectedValue(new IpcError("not_found"));
    const { onCancel } = setup({ id: "i1" });
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened");
    press("Back");
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("telling the popup about unsaved changes", () => {
  const report = vi.fn();
  const dirty = () => report.mock.lastCall![0].dirty;
  const open = (props: Partial<React.ComponentProps<typeof Editor>>) =>
    render(
      <EditorContext value={report}>
        <Editor id={null} kind="login" folders={[]} tabUrl={null} onCancel={() => {}} onSaved={() => {}} {...props} />
      </EditorContext>,
    );
  beforeEach(() => report.mockReset());

  it("counts what a person typed, and not what the editor started with", async () => {
    open({ prefillUrl: "https://github.com/login" });
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    expect(dirty()).toBe(false);
    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "a" } });
    expect(dirty()).toBe(true);
    fireEvent.change(screen.getByLabelText("Email or username"), { target: { value: "" } });
    expect(dirty()).toBe(false);
  });

  it("counts a password the generator just made", async () => {
    open({ prefillPassword: "G3n#rated" });
    await screen.findByText(/^Strength/);
    expect(dirty()).toBe(true);
  });

  it("is told when the editor is gone", () => {
    open({}).unmount();
    expect(report).toHaveBeenLastCalledWith(null);
  });
});
