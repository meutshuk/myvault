import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SyncStatus } from "../../lib/ipc";
import { SignOutConfirm } from "./SignOutConfirm";

const status = (overrides: Partial<SyncStatus> = {}): SyncStatus => ({
  configured: true,
  server_url: "https://vault.example.com",
  email: "user@example.com",
  device_id: "d1",
  pending_changes: 0,
  pending_uploads: 0,
  ...overrides,
});

function renderConfirm(value: SyncStatus | null, onConfirm = vi.fn()) {
  render(<SignOutConfirm status={value} busy={false} onConfirm={onConfirm} onCancel={vi.fn()} />);
  return onConfirm;
}

describe("SignOutConfirm", () => {
  it("has no warning when everything has synced", () => {
    renderConfirm(status());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("warns about changes that have not synced", () => {
    renderConfirm(status({ pending_changes: 1 }));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("1 change made on this device hasn’t synced yet and will be lost.");
    expect(alert).toHaveTextContent("To keep it, unlock and sync");
  });

  it("warns about files that have not uploaded", () => {
    renderConfirm(status({ pending_uploads: 2 }));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("2 files saved on this device haven’t uploaded yet and will be lost.");
    expect(alert).toHaveTextContent("To keep them, unlock and sync");
  });

  it("warns about one file in the singular", () => {
    renderConfirm(status({ pending_uploads: 1 }));
    expect(screen.getByRole("alert")).toHaveTextContent("1 file saved on this device hasn’t uploaded yet and will be lost.");
  });

  it("warns about both at once", () => {
    renderConfirm(status({ pending_changes: 3, pending_uploads: 1 }));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("3 changes made on this device haven’t synced yet");
    expect(alert).toHaveTextContent("1 file saved on this device hasn’t uploaded yet");
    expect(alert).toHaveTextContent("To keep them");
  });

  it("does not warn when the vault was never synced, because it says everything goes", () => {
    renderConfirm(status({ configured: false, pending_uploads: 2 }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(/deleted for good/i)).toBeInTheDocument();
  });

  it("confirms on request", () => {
    const onConfirm = renderConfirm(status());
    fireEvent.click(screen.getByRole("button", { name: /sign out and remove/i }));
    expect(onConfirm).toHaveBeenCalled();
  });
});
