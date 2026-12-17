import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi, onVaultLocked: vi.fn().mockResolvedValue(() => {}) };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import type { CardItem, ItemIndexEntry, LoginItem, SshHostItem, SshKeyItem } from "../../lib/ipc";
import { ItemDetail } from "./ItemDetail";

const login: LoginItem = {
  type: "login",
  name: "GitHub",
  username: "user@example.com",
  password: "s3cret",
  urls: ["github.com"],
  notes: "2FA enabled",
};

beforeEach(() => resetFakeApi());

const entry = (id: string, item_type: ItemIndexEntry["item_type"], name: string): ItemIndexEntry => ({
  id,
  item_type,
  name,
  username: null,
  subtitle: null,
  updated_at: "2026-12-03T10:00:00Z",
});

const cardItem: CardItem = {
  type: "card",
  name: "Travel Visa",
  cardholder_name: "Alex Doe",
  number: "4111111111111111",
  exp_month: "09",
  exp_year: "2030",
  code: "123",
  pin: "4321",
  notes: "For trips",
};

const index: ItemIndexEntry[] = [
  entry("1", "login", "GitHub"),
  entry("c1", "card", "Travel Visa"),
  entry("h1", "ssh_host", "prod-web-01"),
  entry("k1", "ssh_key", "laptop-ed25519"),
];

const publicKey =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGWZUMG1Sv0mSSEmp9be4E8j/HFFB9Gv6AO833OPlRrD fixture";

const keyItem: SshKeyItem = {
  type: "ssh_key",
  name: "laptop-ed25519",
  key_type: "ed25519",
  public_key: publicKey,
  private_key: "",
  passphrase: "",
  notes: "",
};

const host = (host_keys: SshHostItem["host_keys"]): SshHostItem => ({
  type: "ssh_host",
  name: "prod-web-01",
  hostname: "10.0.0.4",
  port: 22,
  username: "deploy",
  auth: { method: "key", key_item_id: "k1" },
  host_keys,
  notes: "",
});

function renderDetail(
  overrides: {
    id?: string;
    onDeleted?: () => void;
    onEdit?: () => void;
    onConnect?: (id: string) => void;
    onSelect?: (id: string) => void;
    onChanged?: () => void;
    folders?: { id: string; name: string }[];
  } = {},
) {
  return render(
    <ItemDetail
      id={overrides.id ?? "1"}
      copyClearSecs={45}
      items={index}
      folders={overrides.folders}
      onEdit={overrides.onEdit ?? (() => {})}
      onDeleted={overrides.onDeleted ?? (() => {})}
      onConnect={overrides.onConnect ?? (() => {})}
      onSelect={overrides.onSelect}
      onChanged={overrides.onChanged}
    />,
  );
}

describe("ItemDetail one-time codes", () => {
  const withTotp = { ...login, totp: "JBSWY3DPEHPK3PXP" };

  it("shows the current code with a copy button for a login that has a secret", async () => {
    fakeApi.itemGet.mockResolvedValue(withTotp);
    fakeApi.itemTotp.mockResolvedValue({ code: "287082", period: 30, remaining_secs: 20 });
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    renderDetail();

    expect(await screen.findByText("287 082")).toBeInTheDocument();
    expect(fakeApi.itemTotp).toHaveBeenCalledWith("1");
    // The secret is never shown.
    expect(screen.queryByText(/JBSWY3DPEHPK3PXP/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Copy one-time code" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("1", "totp"));
    expect(await screen.findByRole("status")).toHaveTextContent(/one-time code copied/i);
  });

  it("shows nothing about codes for a login without a secret", async () => {
    fakeApi.itemGet.mockResolvedValue({ ...login, totp: "" });
    renderDetail();
    await screen.findByText("GitHub");

    expect(screen.queryByText(/2fa code/i)).not.toBeInTheDocument();
    expect(fakeApi.itemTotp).not.toHaveBeenCalled();
  });

  it("does not ask for codes for a login saved before codes existed", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    renderDetail();
    await screen.findByText("GitHub");
    expect(fakeApi.itemTotp).not.toHaveBeenCalled();
  });
});

describe("ItemDetail for a credit card", () => {
  it("shows the number as its last four digits and hides the code and PIN", async () => {
    fakeApi.itemGet.mockResolvedValue(cardItem);
    renderDetail({ id: "c1" });

    expect(await screen.findByText("Travel Visa")).toBeInTheDocument();
    expect(screen.getByText("Credit card")).toBeInTheDocument();
    expect(screen.getByText("Alex Doe")).toBeInTheDocument();
    expect(screen.getByLabelText("Card number hidden")).toHaveTextContent("•••• 1111");
    expect(screen.getByText("09/30")).toBeInTheDocument();
    expect(screen.getByLabelText("Security code hidden")).toHaveTextContent("•••");
    expect(screen.getByLabelText("PIN hidden")).toHaveTextContent("••••");
    expect(screen.getByText("For trips")).toBeInTheDocument();

    expect(screen.queryByText(/4111/)).not.toBeInTheDocument();
    expect(screen.queryByText("123")).not.toBeInTheDocument();
    expect(screen.queryByText("4321")).not.toBeInTheDocument();
  });

  it("reveals the number in groups and hides it again", async () => {
    fakeApi.itemGet.mockResolvedValue(cardItem);
    renderDetail({ id: "c1" });
    await screen.findByText("Travel Visa");

    fireEvent.click(screen.getByRole("button", { name: "Show card number" }));
    expect(screen.getByText("4111 1111 1111 1111")).toBeInTheDocument();
    // Only the number was revealed.
    expect(screen.getByLabelText("Security code hidden")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Hide card number" }));
    expect(screen.queryByText("4111 1111 1111 1111")).not.toBeInTheDocument();
  });

  it("reveals the security code and PIN one at a time", async () => {
    fakeApi.itemGet.mockResolvedValue(cardItem);
    renderDetail({ id: "c1" });
    await screen.findByText("Travel Visa");

    fireEvent.click(screen.getByRole("button", { name: "Show security code" }));
    expect(screen.getByText("123")).toBeInTheDocument();
    expect(screen.queryByText("4321")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show pin" }));
    expect(screen.getByText("4321")).toBeInTheDocument();
  });

  it("copies each value through the Rust core", async () => {
    fakeApi.itemGet.mockResolvedValue(cardItem);
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    renderDetail({ id: "c1" });
    await screen.findByText("Travel Visa");

    fireEvent.click(screen.getByRole("button", { name: "Copy card number" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("c1", "number"));
    expect(await screen.findByRole("status")).toHaveTextContent(/card number copied/i);

    fireEvent.click(screen.getByRole("button", { name: "Copy security code" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("c1", "code"));

    fireEvent.click(screen.getByRole("button", { name: "Copy pin" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("c1", "pin"));

    fireEvent.click(screen.getByRole("button", { name: "Copy cardholder name" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("c1", "cardholder_name"));
  });

  it("shows what is not set and offers nothing to copy for it", async () => {
    fakeApi.itemGet.mockResolvedValue({
      ...cardItem,
      cardholder_name: "",
      number: "",
      exp_month: "",
      exp_year: "",
      code: "",
      pin: "",
      notes: "",
    });
    renderDetail({ id: "c1" });
    await screen.findByText("Travel Visa");

    expect(screen.getAllByText("Not set")).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^copy/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^show/i })).not.toBeInTheDocument();
  });

  it("opens the card in the editor", async () => {
    fakeApi.itemGet.mockResolvedValue(cardItem);
    const onEdit = vi.fn();
    renderDetail({ id: "c1", onEdit });
    await screen.findByText("Travel Visa");

    fireEvent.click(screen.getByRole("button", { name: /^edit$/i }));
    expect(onEdit).toHaveBeenCalledWith(cardItem);
  });
});

describe("ItemDetail", () => {
  it("masks the password until revealed", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    renderDetail();

    expect(await screen.findByText("GitHub")).toBeInTheDocument();
    expect(screen.queryByText("s3cret")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /show/i }));
    const secret = screen.getByText((_, element) => element?.className === "secret");
    expect(secret).toHaveTextContent("s3cret");
    expect(screen.getByText("3")).toHaveClass("char-digit");

    fireEvent.click(screen.getByRole("button", { name: /hide/i }));
    expect(screen.queryByText((_, element) => element?.className === "secret")).not.toBeInTheDocument();
  });

  it("stars an item through the Rust core and tells the list to reload", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.itemSetFavorite.mockResolvedValue(undefined);
    const onChanged = vi.fn();
    renderDetail({ onChanged });

    const star = await screen.findByRole("button", { name: /add to favorites/i });
    expect(star).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(star);

    await vi.waitFor(() => expect(fakeApi.itemSetFavorite).toHaveBeenCalledWith("1", true));
    expect(await screen.findByRole("button", { name: /remove from favorites/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it("shows the folder an item is filed in", async () => {
    fakeApi.itemGet.mockResolvedValue({ ...login, folder_id: "f1" });
    renderDetail({ folders: [{ id: "f1", name: "Work" }] });

    expect(await screen.findByText("Work")).toBeInTheDocument();
  });

  it("shows the folder as a pill beside the item kind, not inside its text", async () => {
    fakeApi.itemGet.mockResolvedValue({ ...login, folder_id: "f1" });
    renderDetail({ folders: [{ id: "f1", name: "Work" }] });

    const pill = (await screen.findByText("Work")).closest(".tag");
    expect(pill).not.toBeNull();
    expect(pill).toHaveAttribute("title", "Folder: Work");
    // Kind and folder are siblings in one row, so they can be centred together.
    expect(pill?.previousElementSibling).toHaveTextContent("Login");
  });

  it("shows no folder for an item outside every folder", async () => {
    fakeApi.itemGet.mockResolvedValue({ ...login, folder_id: "gone" });
    renderDetail({ folders: [{ id: "f1", name: "Work" }] });

    await screen.findByText("GitHub");
    expect(screen.queryByText("Work")).not.toBeInTheDocument();
  });

  it("removes the star from a favorite", async () => {
    fakeApi.itemGet.mockResolvedValue({ ...login, favorite: true });
    fakeApi.itemSetFavorite.mockResolvedValue(undefined);
    renderDetail();

    fireEvent.click(await screen.findByRole("button", { name: /remove from favorites/i }));

    await vi.waitFor(() => expect(fakeApi.itemSetFavorite).toHaveBeenCalledWith("1", false));
    expect(await screen.findByRole("button", { name: /add to favorites/i })).toBeInTheDocument();
  });

  it("copies a field through the Rust core and counts down to the clear", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    vi.useFakeTimers();
    try {
      renderDetail();
      await act(async () => {});
      expect(screen.getByText("GitHub")).toBeInTheDocument();

      const copyButtons = screen.getAllByRole("button", { name: /^copy password$/i });
      await act(async () => {
        fireEvent.click(copyButtons[copyButtons.length - 1]);
      });
      expect(fakeApi.itemCopyField).toHaveBeenCalledWith("1", "password");
      expect(screen.getByText(/clipboard clears in 45 s/i)).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.getByText(/clipboard clears in 42 s/i)).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(42_000);
      });
      expect(screen.queryByText(/clipboard clears/i)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("copies the username through Rust and says when the clipboard clears", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    renderDetail();

    await screen.findByText("GitHub");
    fireEvent.click(screen.getByRole("button", { name: "Copy username" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("1", "username"));
    expect(await screen.findByRole("status")).toHaveTextContent(/username copied/i);
  });

  it("shows when the item was last edited", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    renderDetail();
    expect(await screen.findByText("Edited 3 Dec 2026")).toBeInTheDocument();
  });

  it("asks before deleting and names the consequence", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.itemDelete.mockResolvedValue(undefined);
    const onDeleted = vi.fn();
    renderDetail({ onDeleted });

    await screen.findByText("GitHub");
    fireEvent.click(screen.getByRole("button", { name: /^delete login…$/i }));
    expect(fakeApi.itemDelete).not.toHaveBeenCalled();
    expect(
      screen.getByText("Delete GitHub from all your devices? You can’t undo this."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^delete login$/i }));
    await vi.waitFor(() => expect(fakeApi.itemDelete).toHaveBeenCalledWith("1"));
    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });

  it("passes the loaded payload to the editor", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    const onEdit = vi.fn();
    renderDetail({ onEdit });

    await screen.findByText("GitHub");
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(onEdit).toHaveBeenCalledWith(login);
  });

  it("surfaces load errors", async () => {
    fakeApi.itemGet.mockRejectedValue("item not found");
    renderDetail();
    expect(await screen.findByText(/item not found/i)).toBeInTheDocument();
  });

  it("connects to a server and opens the key it signs in with", async () => {
    fakeApi.itemGet.mockResolvedValue(host([]));
    const onConnect = vi.fn();
    const onSelect = vi.fn();
    renderDetail({ id: "h1", onConnect, onSelect });

    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    expect(onConnect).toHaveBeenCalledWith("h1");

    fireEvent.click(screen.getByRole("button", { name: /laptop-ed25519/i }));
    expect(onSelect).toHaveBeenCalledWith("k1");
    expect(screen.getByText(/host key not checked yet/i)).toBeInTheDocument();
  });

  it("copies the connect command and the username through the Rust core", async () => {
    fakeApi.itemGet.mockResolvedValue(host([]));
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    renderDetail({ id: "h1" });
    await screen.findByText("prod-web-01");

    // The page shows the command; Rust builds the text that goes on the clipboard.
    expect(screen.getByText("ssh deploy@10.0.0.4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy connect command" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("h1", "connect_command"));
    expect(await screen.findByRole("status")).toHaveTextContent(/connect command copied/i);

    fireEvent.click(screen.getByRole("button", { name: "Copy username" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("h1", "username"));
    expect(await screen.findByText(/username copied/i)).toBeInTheDocument();
    expect(fakeApi.itemCopyField).toHaveBeenCalledTimes(2);
  });

  it("ticks only the button that was copied", async () => {
    fakeApi.itemGet.mockResolvedValue(host([]));
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    renderDetail({ id: "h1" });
    await screen.findByText("prod-web-01");

    const command = screen.getByRole("button", { name: "Copy connect command" });
    const username = screen.getByRole("button", { name: "Copy username" });
    fireEvent.click(username);
    await screen.findByRole("status");
    expect(username).toHaveClass("is-done");
    expect(command).not.toHaveClass("is-done");
  });

  it("draws the trusted host key as a picture", async () => {
    fakeApi.itemGet.mockResolvedValue(
      host([
        {
          key_type: "ssh-ed25519",
          fingerprint: "SHA256:eCX0JCAxMIWiWW5CTArqllfOkOEEeYtq5ZYD33uAr2g",
          added_at: "2026-11-02T09:00:00Z",
        },
      ]),
    );
    renderDetail({ id: "h1" });

    expect(await screen.findByText("Trusted host key")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /picture of the trusted host key/i })).toBeInTheDocument();
    expect(screen.getByText(/trusted since 2 nov 2026/i)).toBeInTheDocument();
  });

  it("shows a key's fingerprint and the servers that use it", async () => {
    fakeApi.itemGet.mockImplementation(async (id: string) => (id === "h1" ? host([]) : keyItem));
    const onSelect = vi.fn();
    renderDetail({ id: "k1", onSelect });

    expect(await screen.findByText("SHA256:eCX0JCAxMIWiWW5CTArqllfOkOEEeYtq5ZYD33uAr2g")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /prod-web-01/i }));
    expect(onSelect).toHaveBeenCalledWith("h1");
  });

  it("lets files be added to the item from its page", async () => {
    const onChanged = vi.fn();
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.attachmentList.mockResolvedValueOnce([]).mockResolvedValue([
      { id: "a1", file_name: "backup-codes.txt", size: 512, mime: "text/plain", state: "synced" },
    ]);
    fakeApi.attachmentAdd.mockResolvedValue({ id: "a1", file_name: "backup-codes.txt", size: 512, mime: "text/plain" });
    renderDetail({ onChanged });

    fireEvent.click(await screen.findByRole("button", { name: /add file/i }));

    expect(await screen.findByText("backup-codes.txt")).toBeInTheDocument();
    expect(fakeApi.attachmentAdd).toHaveBeenCalledWith("1");
    expect(onChanged).toHaveBeenCalled();
  });
});
