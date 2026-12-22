import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { AccountPanel } from "./AccountPanel";

const configured = {
  configured: true,
  server_url: "https://vault.example.com",
  email: "user@example.com",
  device_id: "device-1",
  pending_changes: 0,
  pending_uploads: 0,
};

beforeEach(() => {
  resetFakeApi();
  fakeApi.syncStatus.mockResolvedValue({
    configured: false,
    server_url: null,
    email: null,
    device_id: null,
    pending_changes: 0,
    pending_uploads: 0,
  });
  fakeApi.syncDevices.mockResolvedValue([]);
});

describe("AccountPanel", () => {
  it("shows the sign-in form when no account is configured", async () => {
    render(<AccountPanel />);
    expect(await screen.findByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/master password/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/server url/i)).not.toBeInTheDocument();
  });

  it("connects and reports a newly created account", async () => {
    fakeApi.accountConnect.mockResolvedValue({
      status: configured,
      created: true,
      verification_required: false,
    });
    render(<AccountPanel />);

    fireEvent.change(await screen.findByLabelText(/email/i), {
      target: { value: "user@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/master password/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountConnect).toHaveBeenCalledWith(
        "user@example.com",
        "correct horse battery staple",
        undefined,
        undefined,
      ),
    );
    expect(await screen.findByText(/account created/i)).toBeInTheDocument();
  });

  it("signs in when the account already exists", async () => {
    fakeApi.accountConnect.mockResolvedValue({
      status: configured,
      created: false,
      verification_required: false,
    });
    render(<AccountPanel />);

    fireEvent.change(await screen.findByLabelText(/email/i), {
      target: { value: "user@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/master password/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText(/signed in/i)).toBeInTheDocument();
  });

  it("asks for a verification code when the server requires it", async () => {
    fakeApi.accountConnect
      .mockResolvedValueOnce({
        status: { configured: false, server_url: null, email: null, device_id: null },
        created: false,
        verification_required: true,
      })
      .mockResolvedValueOnce({
        status: configured,
        created: true,
        verification_required: false,
      });
    render(<AccountPanel />);

    fireEvent.change(await screen.findByLabelText(/email/i), {
      target: { value: "new@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/master password/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    fireEvent.change(await screen.findByLabelText(/verification code/i), {
      target: { value: "code-123" },
    });
    fireEvent.change(screen.getByLabelText(/password hint/i), {
      target: { value: "first pet" },
    });
    fireEvent.click(screen.getByRole("button", { name: /verify and create account/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountConnect).toHaveBeenLastCalledWith(
        "new@example.com",
        "correct horse battery staple",
        "code-123",
        "first pet",
      ),
    );
    expect(await screen.findByText(/account created/i)).toBeInTheDocument();
  });

  it("requests a verification code by email", async () => {
    fakeApi.accountRequestVerification.mockResolvedValue(undefined);
    render(<AccountPanel />);

    fireEvent.change(await screen.findByLabelText(/email/i), {
      target: { value: "new@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /email me a code/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountRequestVerification).toHaveBeenCalledWith("new@example.com"),
    );
    expect(await screen.findByText(/code sent/i)).toBeInTheDocument();
  });

  it("syncs and reports the outcome", async () => {
    fakeApi.syncStatus.mockResolvedValue(configured);
    fakeApi.syncNow.mockResolvedValue({ pushed: 2, pulled: 1, conflicts: 1, attachments_blocked: 0, attachments_missing: 0 });
    render(<AccountPanel />);

    fireEvent.click(await screen.findByRole("button", { name: /sync now/i }));
    await vi.waitFor(() => expect(fakeApi.syncNow).toHaveBeenCalled());
    expect(await screen.findByText(/pushed 2, pulled 1, conflicts 1/i)).toBeInTheDocument();
  });

  it("lists devices and revokes one", async () => {
    fakeApi.syncStatus.mockResolvedValue(configured);
    fakeApi.syncDevices.mockResolvedValue([
      {
        id: "device-2",
        name: "laptop",
        created_at: "2026-01-01T00:00:00Z",
        last_seen_at: "2026-01-01T00:00:00Z",
        revoked: false,
      },
    ]);
    fakeApi.syncRevokeDevice.mockResolvedValue(undefined);
    render(<AccountPanel />);

    expect(await screen.findByText("laptop")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /revoke/i }));
    await vi.waitFor(() => expect(fakeApi.syncRevokeDevice).toHaveBeenCalledWith("device-2"));
    expect(await screen.findByText(/revoked/i)).toBeInTheDocument();
  });

  it("signs out and returns to the form", async () => {
    fakeApi.syncStatus.mockResolvedValue(configured);
    fakeApi.accountLogout.mockResolvedValue(undefined);
    render(<AccountPanel />);

    fireEvent.click(await screen.findByRole("button", { name: /^sign out$/i }));
    expect(await screen.findByText(/sign out of user@example.com on this device/i)).toBeInTheDocument();
    expect(fakeApi.accountLogout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^sign out and remove$/i }));
    await vi.waitFor(() => expect(fakeApi.accountLogout).toHaveBeenCalled());
    expect(await screen.findByLabelText(/email/i)).toBeInTheDocument();
  });

  it("deletes the account after asking, and returns to the form", async () => {
    fakeApi.syncStatus.mockResolvedValue(configured);
    fakeApi.accountDelete.mockResolvedValue(undefined);
    const onChanged = vi.fn();
    render(<AccountPanel onChanged={onChanged} />);

    fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(fakeApi.accountDelete).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Master password"), { target: { value: "correct horse" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete account" }));

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(fakeApi.accountDelete).toHaveBeenCalledWith("correct horse");
    expect(onChanged).toHaveBeenCalled();
  });

  it("offers no deletion without an account", async () => {
    render(<AccountPanel />);
    await screen.findByLabelText(/email/i);
    expect(screen.queryByRole("button", { name: "Delete account" })).not.toBeInTheDocument();
  });
});
