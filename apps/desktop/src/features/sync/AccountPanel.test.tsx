import { fireEvent, render, screen } from "@testing-library/react";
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
};

beforeEach(() => {
  resetFakeApi();
  fakeApi.syncStatus.mockResolvedValue({
    configured: false,
    server_url: null,
    email: null,
    device_id: null,
  });
  fakeApi.syncDevices.mockResolvedValue([]);
});

describe("AccountPanel", () => {
  it("shows the sign-in form when no account is configured", async () => {
    render(<AccountPanel onClose={() => {}} />);
    expect(await screen.findByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/master password/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/server url/i)).not.toBeInTheDocument();
  });

  it("connects and reports a newly created account", async () => {
    fakeApi.accountConnect.mockResolvedValue({ status: configured, created: true });
    render(<AccountPanel onClose={() => {}} />);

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
      ),
    );
    expect(await screen.findByText(/account created/i)).toBeInTheDocument();
  });

  it("signs in when the account already exists", async () => {
    fakeApi.accountConnect.mockResolvedValue({ status: configured, created: false });
    render(<AccountPanel onClose={() => {}} />);

    fireEvent.change(await screen.findByLabelText(/email/i), {
      target: { value: "user@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/master password/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText(/signed in/i)).toBeInTheDocument();
  });

  it("syncs and reports the outcome", async () => {
    fakeApi.syncStatus.mockResolvedValue(configured);
    fakeApi.syncNow.mockResolvedValue({ pushed: 2, pulled: 1, conflicts: 1 });
    render(<AccountPanel onClose={() => {}} />);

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
    render(<AccountPanel onClose={() => {}} />);

    expect(await screen.findByText("laptop")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /revoke/i }));
    await vi.waitFor(() => expect(fakeApi.syncRevokeDevice).toHaveBeenCalledWith("device-2"));
    expect(await screen.findByText(/revoked/i)).toBeInTheDocument();
  });

  it("signs out and returns to the form", async () => {
    fakeApi.syncStatus.mockResolvedValue(configured);
    fakeApi.accountLogout.mockResolvedValue(undefined);
    render(<AccountPanel onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: /sign out/i }));
    await vi.waitFor(() => expect(fakeApi.accountLogout).toHaveBeenCalled());
    expect(await screen.findByLabelText(/email/i)).toBeInTheDocument();
  });
});
