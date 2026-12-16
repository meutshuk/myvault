import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import type { SshKeyItem } from "../../lib/ipc";
import { KeyForm } from "./KeyForm";

beforeEach(() => resetFakeApi());

describe("KeyForm", () => {
  it("generates a key in Rust and reports the new id", async () => {
    fakeApi.sshKeyGenerate.mockResolvedValue({
      id: "key-1",
      key_type: "ssh-ed25519",
      public_key: "ssh-ed25519 AAAA",
    });
    const onCreated = vi.fn();

    render(
      <KeyForm id={null} item={null} onCreated={onCreated} onSave={vi.fn()} onCancel={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "prod" } });
    fireEvent.click(screen.getByRole("button", { name: /generate key/i }));

    await vi.waitFor(() => expect(fakeApi.sshKeyGenerate).toHaveBeenCalledWith("prod", "ssh-ed25519"));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("key-1"));
  });

  it("stars a generated key after it is created", async () => {
    fakeApi.sshKeyGenerate.mockResolvedValue({
      id: "key-1",
      key_type: "ssh-ed25519",
      public_key: "ssh-ed25519 AAAA",
    });
    fakeApi.itemSetFavorite.mockResolvedValue(undefined);
    const onCreated = vi.fn();

    render(
      <KeyForm id={null} item={null} onCreated={onCreated} onSave={vi.fn()} onCancel={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "prod" } });
    fireEvent.click(screen.getByRole("button", { name: /add to favorites/i }));
    fireEvent.click(screen.getByRole("button", { name: /generate key/i }));

    await vi.waitFor(() => expect(fakeApi.itemSetFavorite).toHaveBeenCalledWith("key-1", true));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("key-1"));
  });

  it("files a generated key in the chosen folder after it is created", async () => {
    fakeApi.sshKeyGenerate.mockResolvedValue({
      id: "key-1",
      key_type: "ssh-ed25519",
      public_key: "ssh-ed25519 AAAA",
    });
    fakeApi.itemSetFolder.mockResolvedValue(undefined);
    const onCreated = vi.fn();

    render(
      <KeyForm
        id={null}
        item={null}
        folders={[{ id: "f1", name: "Work" }]}
        onCreated={onCreated}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "prod" } });
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "f1" } });
    fireEvent.click(screen.getByRole("button", { name: /generate key/i }));

    await vi.waitFor(() => expect(fakeApi.itemSetFolder).toHaveBeenCalledWith("key-1", "f1"));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("key-1"));
  });

  it("does not touch the favorite flag of a key that was not starred", async () => {
    fakeApi.sshKeyGenerate.mockResolvedValue({
      id: "key-1",
      key_type: "ssh-ed25519",
      public_key: "ssh-ed25519 AAAA",
    });
    const onCreated = vi.fn();

    render(
      <KeyForm id={null} item={null} onCreated={onCreated} onSave={vi.fn()} onCancel={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "prod" } });
    fireEvent.click(screen.getByRole("button", { name: /generate key/i }));

    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("key-1"));
    expect(fakeApi.itemSetFavorite).not.toHaveBeenCalled();
  });

  it("imports a pasted private key", async () => {
    fakeApi.sshKeyImport.mockResolvedValue({
      id: "key-2",
      key_type: "ssh-ed25519",
      public_key: "ssh-ed25519 AAAA",
    });
    const onCreated = vi.fn();

    render(
      <KeyForm id={null} item={null} onCreated={onCreated} onSave={vi.fn()} onCancel={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "imported" } });
    fireEvent.click(screen.getByRole("button", { name: /import a key/i }));
    fireEvent.change(screen.getByLabelText("Private key"), {
      target: { value: "-----BEGIN OPENSSH PRIVATE KEY-----" },
    });
    fireEvent.change(screen.getByLabelText(/passphrase/i), { target: { value: "hunter42" } });
    fireEvent.click(screen.getByRole("button", { name: /import key/i }));

    await vi.waitFor(() =>
      expect(fakeApi.sshKeyImport).toHaveBeenCalledWith(
        "imported",
        "-----BEGIN OPENSSH PRIVATE KEY-----",
        "hunter42",
      ),
    );
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("key-2"));
  });

  it("loads a private key from a file", async () => {
    render(
      <KeyForm id={null} item={null} onCreated={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /import a key/i }));
    const file = new File(["-----BEGIN OPENSSH PRIVATE KEY-----\nabc"], "id_ed25519", {
      type: "text/plain",
    });
    fireEvent.change(screen.getByLabelText("Private key file"), { target: { files: [file] } });

    await vi.waitFor(() =>
      expect(screen.getByLabelText("Private key")).toHaveValue(
        "-----BEGIN OPENSSH PRIVATE KEY-----\nabc",
      ),
    );
    expect(screen.getByLabelText(/^title/i)).toHaveValue("id_ed25519");
  });

  it("requires a name before generating", () => {
    const onCreated = vi.fn();
    render(
      <KeyForm id={null} item={null} onCreated={onCreated} onSave={vi.fn()} onCancel={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /generate key/i }));
    expect(screen.getByText(/give this key a name/i)).toBeInTheDocument();
    expect(fakeApi.sshKeyGenerate).not.toHaveBeenCalled();
  });

  it("edits metadata while preserving the stored private key", async () => {
    const item: SshKeyItem = {
      type: "ssh_key",
      name: "prod",
      key_type: "ssh-ed25519",
      public_key: "ssh-ed25519 AAAA",
      private_key: "-----BEGIN OPENSSH PRIVATE KEY-----",
      passphrase: "",
      notes: "",
    };
    const onSave = vi.fn().mockResolvedValue(undefined);

    render(
      <KeyForm id="key-1" item={item} onCreated={vi.fn()} onSave={onSave} onCancel={vi.fn()} />,
    );

    expect(screen.getByLabelText(/public key/i)).toHaveValue("ssh-ed25519 AAAA");
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        "key-1",
        expect.objectContaining({
          type: "ssh_key",
          name: "prod",
          private_key: "-----BEGIN OPENSSH PRIVATE KEY-----",
        }),
      ),
    );
  });
});
