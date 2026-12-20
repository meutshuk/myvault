import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ItemIndexEntry } from "../../lib/ipc";
import { HostForm } from "./HostForm";

const items: ItemIndexEntry[] = [
  {
    id: "key-1",
    item_type: "ssh_key",
    name: "prod-key",
    username: null,
    updated_at: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "login-1",
    item_type: "login",
    name: "prod-login",
    username: "deploy",
    updated_at: "2026-01-01T00:00:00.000Z",
  },
];

function fillBasics() {
  fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "prod-web" } });
  fireEvent.change(screen.getByLabelText(/hostname or ip/i), {
    target: { value: "10.0.0.5" },
  });
  fireEvent.change(screen.getByLabelText(/^username$/i), { target: { value: "deploy" } });
}

describe("HostForm", () => {
  it("saves a host that authenticates with a stored key", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <HostForm
        id={null}
        item={null}
        items={items}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );

    fillBasics();
    fireEvent.change(screen.getByLabelText(/^identity key$/i), { target: { value: "key-1" } });
    fireEvent.click(screen.getByRole("button", { name: /create ssh host/i }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          type: "ssh_host",
          name: "prod-web",
          hostname: "10.0.0.5",
          port: 22,
          username: "deploy",
          auth: { method: "key", key_item_id: "key-1" },
          host_keys: [],
        }),
      ),
    );
  });

  it("saves the favorite flag and keeps the folder", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const item = {
      type: "ssh_host" as const,
      name: "prod-web",
      hostname: "10.0.0.5",
      port: 22,
      username: "deploy",
      auth: { method: "key" as const, key_item_id: "key-1" },
      host_keys: [],
      notes: "",
      folder_id: "folder-1",
    };
    render(<HostForm id="h1" item={item} items={items} onSave={onSave} onCancel={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /add to favorites/i }));
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        "h1",
        expect.objectContaining({ favorite: true, folder_id: "folder-1" }),
      ),
    );
  });

  it("supports password authentication from a login item", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <HostForm id={null} item={null} items={items} onSave={onSave} onCancel={vi.fn()} />,
    );

    fillBasics();
    fireEvent.click(screen.getByRole("button", { name: /password from a login/i }));
    fireEvent.change(screen.getByLabelText(/^login$/i), { target: { value: "login-1" } });
    fireEvent.click(screen.getByRole("button", { name: /create ssh host/i }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ auth: { method: "password", login_item_id: "login-1" } }),
      ),
    );
  });

  it("requires a hostname, username, and credential", () => {
    const onSave = vi.fn();
    render(
      <HostForm id={null} item={null} items={items} onSave={onSave} onCancel={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText(/^title/i), { target: { value: "prod-web" } });
    fireEvent.click(screen.getByRole("button", { name: /create ssh host/i }));

    expect(screen.getByText(/enter a hostname or ip address/i)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("rejects an out-of-range port", () => {
    const onSave = vi.fn();
    render(
      <HostForm id={null} item={null} items={items} onSave={onSave} onCancel={vi.fn()} />,
    );

    fillBasics();
    fireEvent.change(screen.getByLabelText(/^identity key$/i), { target: { value: "key-1" } });
    fireEvent.change(screen.getByLabelText(/port/i), { target: { value: "70000" } });
    fireEvent.click(screen.getByRole("button", { name: /create ssh host/i }));

    expect(screen.getByText(/port between 1 and 65535/i)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("can forget a trusted host key", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const host = {
      type: "ssh_host" as const,
      name: "prod-web",
      hostname: "10.0.0.5",
      port: 22,
      username: "deploy",
      auth: { method: "key" as const, key_item_id: "key-1" },
      host_keys: [
        {
          key_type: "ssh-ed25519",
          fingerprint: "SHA256:old",
          added_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      notes: "",
    };

    render(
      <HostForm id="host-1" item={host} items={items} onSave={onSave} onCancel={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /forget/i }));
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        "host-1",
        expect.objectContaining({ host_keys: [] }),
      ),
    );
  });

  it("says when there is no key to sign in with yet", () => {
    render(<HostForm id={null} item={null} items={[]} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText(/no ssh keys saved yet/i)).toBeInTheDocument();
  });
});
