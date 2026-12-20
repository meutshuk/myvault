import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

  beforeEach(() => {
    resetFakeApi();
    onImported.mockReset();
  });

  it("renders the import tab by default", () => {
    render(<ImpexPanel onImported={onImported} />);
    expect(screen.getByRole("heading", { name: /import and export/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/source format/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/backup passphrase/i)).toBeInTheDocument();
  });

  it("requires passphrase for MyVault format", async () => {
    render(<ImpexPanel onImported={onImported} />);

    fireEvent.change(screen.getByLabelText(/or paste content/i), {
      target: { value: '{"format":"myvault-backup"}' },
    });
    fireEvent.click(screen.getByRole("button", { name: /import items/i }));

    expect(await screen.findByText(/enter the backup passphrase/i)).toBeInTheDocument();
    expect(fakeApi.vaultImport).not.toHaveBeenCalled();
  });

  it("imports items successfully and notifies parent", async () => {
    fakeApi.vaultImport.mockResolvedValue({
      total: 3,
      folders: 0,
      logins: 2,
      notes: 1,
      cards: 0,
      ssh_keys: 0,
      ssh_hosts: 0,
    });

    render(<ImpexPanel onImported={onImported} />);

    fireEvent.change(screen.getByLabelText(/source format/i), {
      target: { value: "bitwarden" },
    });
    // Bitwarden does not require passphrase
    expect(screen.queryByLabelText(/backup passphrase/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/or paste content/i), {
      target: { value: '{"items":[]}' },
    });
    fireEvent.click(screen.getByRole("button", { name: /import items/i }));

    expect(await screen.findByText(/imported 3 items/i)).toHaveTextContent(/0 cards/);
    expect(fakeApi.vaultImport).toHaveBeenCalledWith("bitwarden", '{"items":[]}', undefined);
    expect(onImported).toHaveBeenCalled();
  });

  it("says how many folders an import created", async () => {
    fakeApi.vaultImport.mockResolvedValue({
      total: 1,
      folders: 2,
      logins: 1,
      notes: 0,
      cards: 0,
      ssh_keys: 0,
      ssh_hosts: 0,
    });

    render(<ImpexPanel onImported={onImported} />);
    fireEvent.change(screen.getByLabelText(/source format/i), { target: { value: "bitwarden" } });
    fireEvent.change(screen.getByLabelText(/or paste content/i), { target: { value: '{"items":[]}' } });
    fireEvent.click(screen.getByRole("button", { name: /import items/i }));

    expect(await screen.findByText(/2 folders created/i)).toBeInTheDocument();
  });

  it("says attached files are not part of an export", () => {
    render(<ImpexPanel onImported={onImported} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));

    expect(screen.getByRole("note")).toHaveTextContent(/attached files aren’t part of a backup or a csv/i);
  });

  it("switches to export tab and validates passphrase match", async () => {
    render(<ImpexPanel onImported={onImported} />);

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
    render(<ImpexPanel onImported={onImported} />);

    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));

    const csvBtn = screen.getByRole("button", { name: /export plaintext csv/i });
    expect(csvBtn).toBeDisabled();

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);
    expect(csvBtn).toBeEnabled();

    fireEvent.click(csvBtn);
    await vi.waitFor(() => expect(fakeApi.vaultExportCsv).toHaveBeenCalled());
  });

  describe("on Android", () => {
    beforeEach(() => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
        "Mozilla/5.0 (Linux; Android 16; Pixel 6 Pro) AppleWebKit/537.36 Mobile Safari/537.36",
      );
    });
    afterEach(() => vi.restoreAllMocks());

    it("saves the encrypted backup through Rust instead of downloading it", async () => {
      fakeApi.vaultExportEncryptedSave.mockResolvedValue(true);
      render(<ImpexPanel onImported={onImported} />);
      fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
      fireEvent.change(screen.getByLabelText(/^backup passphrase/i), { target: { value: "long enough pass" } });
      fireEvent.change(screen.getByLabelText(/confirm passphrase/i), { target: { value: "long enough pass" } });
      fireEvent.click(screen.getByRole("button", { name: /save encrypted backup/i }));

      expect(await screen.findByText("Encrypted backup saved.")).toBeInTheDocument();
      expect(fakeApi.vaultExportEncryptedSave).toHaveBeenCalledWith(
        "long enough pass",
        expect.stringMatching(/^myvault-backup-\d{4}-\d{2}-\d{2}\.myvault$/),
      );
      expect(fakeApi.vaultExportEncrypted).not.toHaveBeenCalled();
    });

    it("says nothing was saved when the dialog is closed", async () => {
      fakeApi.vaultExportEncryptedSave.mockResolvedValue(false);
      render(<ImpexPanel onImported={onImported} />);
      fireEvent.click(screen.getByRole("button", { name: /^export$/i }));
      fireEvent.change(screen.getByLabelText(/^backup passphrase/i), { target: { value: "long enough pass" } });
      fireEvent.change(screen.getByLabelText(/confirm passphrase/i), { target: { value: "long enough pass" } });
      fireEvent.click(screen.getByRole("button", { name: /save encrypted backup/i }));

      await waitFor(() => expect(fakeApi.vaultExportEncryptedSave).toHaveBeenCalled());
      expect(screen.queryByText("Encrypted backup saved.")).not.toBeInTheDocument();
    });
  });
});

