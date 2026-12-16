import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi, onVaultLocked: vi.fn().mockResolvedValue(() => {}) };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import type { ItemIndexEntry, LoginItem, SshHostItem, SshKeyItem } from "../../lib/ipc";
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

const index: ItemIndexEntry[] = [
  entry("1", "login", "GitHub"),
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

    fireEvent.click(await screen.findByRole("button", { name: /connect/i }));
    expect(onConnect).toHaveBeenCalledWith("h1");

    fireEvent.click(screen.getByRole("button", { name: /laptop-ed25519/i }));
    expect(onSelect).toHaveBeenCalledWith("k1");
    expect(screen.getByText(/host key not checked yet/i)).toBeInTheDocument();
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
});
