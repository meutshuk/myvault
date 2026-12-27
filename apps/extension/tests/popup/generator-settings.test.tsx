import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { fakeBrowser } from "wxt/testing/fake-browser";

import { Generator } from "../../src/popup/screens/Generator";
import { Settings } from "../../src/popup/screens/Settings";

const send = vi.fn();
vi.mock("../../src/popup/ipc", async (original) => ({
  ...(await original<typeof import("../../src/popup/ipc")>()),
  send: (message: unknown) => send(message),
}));
const copyText = vi.fn();
vi.mock("../../src/popup/clipboard", () => ({ copyText: (text: string) => copyText(text) }));

let counter = 0;
beforeEach(() => {
  fakeBrowser.runtime.getManifest = (() => ({ version: "0.1.0" })) as never;
  send.mockReset();
  copyText.mockReset().mockResolvedValue(true);
  counter = 0;
});

describe("Generator", () => {
  beforeEach(() => {
    send.mockImplementation(async (message: { type: string }) =>
      message.type === "generate_password" ? { password: ["first", "second", "third"][counter++ % 3], bits: 95 } : null,
    );
  });

  it("shows a password with its strength, and makes a new one when asked", async () => {
    render(<Generator onSave={() => {}} />);
    expect(await screen.findByText("first")).toBeInTheDocument();
    expect(screen.getByText("Strong, 5 characters")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New password" }));
    expect(await screen.findByText("second")).toBeInTheDocument();
  });

  it("asks for a new password when options change", async () => {
    render(<Generator onSave={() => {}} />);
    await screen.findByText("first");
    fireEvent.change(screen.getByLabelText("Length"), { target: { value: "32" } });
    await waitFor(() =>
      expect(send).toHaveBeenLastCalledWith({ type: "generate_password", options: { length: 32, uppercase: true, lowercase: true, digits: true, symbols: true } }),
    );
    fireEvent.click(screen.getByLabelText("Symbols (!@#$%^&*)"));
    await waitFor(() =>
      expect(send).toHaveBeenLastCalledWith({ type: "generate_password", options: { length: 32, uppercase: true, lowercase: true, digits: true, symbols: false } }),
    );
  });

  it("will not turn off the last kind of character", async () => {
    render(<Generator onSave={() => {}} />);
    await screen.findByText("first");
    for (const label of ["Uppercase (A–Z)", "Lowercase (a–z)", "Numbers (0–9)"]) fireEvent.click(screen.getByLabelText(label));
    fireEvent.click(screen.getByLabelText("Symbols (!@#$%^&*)"));
    expect(screen.getByLabelText("Symbols (!@#$%^&*)")).toBeChecked();
  });

  it("copies and saves the shown password", async () => {
    const onSave = vi.fn();
    render(<Generator onSave={onSave} />);
    await screen.findByText("first");
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("first"));
    fireEvent.click(screen.getByRole("button", { name: "Save as new login" }));
    expect(onSave).toHaveBeenCalledWith("first");
  });
});

describe("Settings", () => {
  const sync = { syncing: false, lastSyncedAt: null, pending: 0, offline: false };
  const status = { state: "unlocked" as const, email: "me@example.com", sync };
  const bin = { trashed: 0, onTrash: () => {} };
  const SETTINGS = { autoLockMinutes: 15, lockOnSystemLock: true, matchMode: "base_domain", offerToSave: true, neverSave: ["shop.test"] };

  beforeEach(() => {
    send.mockImplementation(async (message: { type: string; settings?: object }) => {
      if (message.type === "get_settings") return SETTINGS;
      if (message.type === "set_settings") return { ...SETTINGS, ...message.settings };
      if (message.type === "sync_status") return { ...sync, lastSyncedAt: Date.now() };
      return null;
    });
  });

  it("shows the current settings and saves a change", async () => {
    render(<Settings status={status} {...bin} onChange={() => {}} />);
    const select = await screen.findByLabelText("Lock the vault after");
    expect(select).toHaveValue("15");
    fireEvent.change(select, { target: { value: "0" } });
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "set_settings", settings: { autoLockMinutes: 0 } }));
    await waitFor(() => expect(select).toHaveValue("0"));
  });

  it("changes the matching mode and the lock-on-computer-lock switch", async () => {
    render(<Settings status={status} {...bin} onChange={() => {}} />);
    await screen.findByLabelText("Lock the vault after");
    fireEvent.click(screen.getByLabelText(/Same host/));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "set_settings", settings: { matchMode: "host" } }));
    fireEvent.click(screen.getByLabelText("Lock when the computer locks"));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "set_settings", settings: { lockOnSystemLock: false } }));
  });

  it("turns the save offer off and lets a site be removed from the never list", async () => {
    render(<Settings status={status} {...bin} onChange={() => {}} />);
    await screen.findByText("shop.test");
    fireEvent.click(screen.getByLabelText("Offer to save and update logins"));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "set_settings", settings: { offerToSave: false } }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: "set_settings", settings: { neverSave: [] } }));
  });

  it("syncs on request and says when it last did", async () => {
    render(<Settings status={status} {...bin} onChange={() => {}} />);
    await screen.findByText("Not synced yet");
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    expect(await screen.findByText("Synced just now")).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith({ type: "sync_now" });
  });

  it("reports waiting changes while offline", async () => {
    render(<Settings status={{ ...status, sync: { ...sync, offline: true, pending: 2 } }} {...bin} onChange={() => {}} />);
    expect(await screen.findByText("Offline · 2 changes waiting")).toBeInTheDocument();
  });

  it("asks before signing out", async () => {
    const onChange = vi.fn();
    render(<Settings status={status} {...bin} onChange={onChange} />);
    await screen.findByText("me@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Changes not yet synced here are lost");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(send).not.toHaveBeenCalledWith({ type: "sign_out" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith({ type: "sign_out" });
  });

  it("leads to the trash, with how much is in it", async () => {
    const onTrash = vi.fn();
    render(<Settings status={status} onChange={() => {}} trashed={2} onTrash={onTrash} />);
    fireEvent.click(await screen.findByRole("button", { name: /Trash.*2/ }));
    expect(onTrash).toHaveBeenCalled();
  });

  it("links to the page that deletes the account", async () => {
    render(<Settings status={status} {...bin} onChange={() => {}} />);
    const link = await screen.findByRole("link", { name: "Delete account" });
    expect(link).toHaveAttribute("href", "http://127.0.0.1:8000/delete-account");
    expect(link).toHaveAttribute("target", "_blank");
  });
});
