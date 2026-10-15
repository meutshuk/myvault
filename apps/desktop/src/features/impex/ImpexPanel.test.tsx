import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return {
    ...actual,
    api: fakeApi,
  };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { ImpexPanel } from "./ImpexPanel";

describe("ImpexPanel", () => {
  const onImported = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    resetFakeApi();
    onImported.mockReset();
    onClose.mockReset();
  });

  it("renders the import tab by default", () => {
    render(<ImpexPanel onImported={onImported} onClose={onClose} />);
    expect(screen.getByRole("heading", { name: /import & export/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/source format/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/backup passphrase/i)).toBeInTheDocument();
  });

  it("requires passphrase for MyVault format", async () => {
    render(<ImpexPanel onImported={onImported} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText(/or paste content/i), {
      target: { value: '{"format":"myvault-backup"}' },
    });
    fireEvent.click(screen.getByRole("button", { name: /import items/i }));

    expect(await screen.findByText(/passphrase is required/i)).toBeInTheDocument();
    expect(fakeApi.vaultImport).not.toHaveBeenCalled();
  });

  it("imports items successfully and notifies parent", async () => {
    fakeApi.vaultImport.mockResolvedValue({
      total: 3,
      logins: 2,
      notes: 1,
      ssh_keys: 0,
      ssh_hosts: 0,
    });

    render(<ImpexPanel onImported={onImported} onClose={onClose} />);

    fireEvent.change(screen.getByLabelText(/source format/i), {
      target: { value: "bitwarden" },
    });
    // Bitwarden does not require passphrase
    expect(screen.queryByLabelText(/backup passphrase/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/or paste content/i), {
      target: { value: '{"items":[]}' },
    });
    fireEvent.click(screen.getByRole("button", { name: /import items/i }));

    expect(await screen.findByText(/successfully imported 3 items/i)).toBeInTheDocument();
    expect(fakeApi.vaultImport).toHaveBeenCalledWith("bitwarden", '{"items":[]}', undefined);
    expect(onImported).toHaveBeenCalled();
  });

  it("switches to export tab and validates passphrase match", async () => {
    render(<ImpexPanel onImported={onImported} onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
    expect(screen.getByText(/encrypted backup \(\.myvault\)/i)).toBeInTheDocument();

    const passInput = screen.getByLabelText(/^backup passphrase$/i);
    const confirmInput = screen.getByLabelText(/^confirm passphrase$/i);

    fireEvent.change(passInput, { target: { value: "short" } });
    fireEvent.change(confirmInput, { target: { value: "short" } });

    const exportBtn = screen.getByRole("button", { name: /download encrypted backup/i });
    expect(exportBtn).toBeDisabled();

    fireEvent.change(passInput, { target: { value: "valid-passphrase" } });
    fireEvent.change(confirmInput, { target: { value: "mismatched-passphrase" } });
    expect(exportBtn).toBeDisabled();

    fireEvent.change(confirmInput, { target: { value: "valid-passphrase" } });
    expect(exportBtn).toBeEnabled();
  });

  it("requires confirmation checkbox before plaintext CSV export", async () => {
    fakeApi.vaultExportCsv.mockResolvedValue("type,name\n");
    render(<ImpexPanel onImported={onImported} onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));

    const csvBtn = screen.getByRole("button", { name: /export plaintext csv/i });
    expect(csvBtn).toBeDisabled();

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);
    expect(csvBtn).toBeEnabled();

    fireEvent.click(csvBtn);
    await vi.waitFor(() => expect(fakeApi.vaultExportCsv).toHaveBeenCalled());
  });
});
