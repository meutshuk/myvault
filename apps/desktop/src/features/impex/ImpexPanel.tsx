import { useState, type ChangeEvent, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { api, toMessage, type ImportSummary } from "../../lib/ipc";

type Props = {
  onImported: () => Promise<void> | void;
};

type ImpexTab = "import" | "export";
type ImportFormat = "myvault" | "bitwarden" | "1password";

function downloadFile(filename: string, content: string, contentType: string) {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function ImpexPanel({ onImported }: Props) {
  const [activeTab, setActiveTab] = useState<ImpexTab>("import");

  // Import state
  const [format, setFormat] = useState<ImportFormat>("myvault");
  const [content, setContent] = useState("");
  const [fileName, setFileName] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importResult, setImportResult] = useState<ImportSummary | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Export state
  const [exportPassphrase, setExportPassphrase] = useState("");
  const [exportConfirm, setExportConfirm] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState(false);

  // CSV export state
  const [csvConfirmed, setCsvConfirmed] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvSuccess, setCsvSuccess] = useState(false);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    try {
      const text = await file.text();
      setContent(text);
      setImportError(null);
    } catch {
      setImportError("Couldn’t read that file. Try choosing it again.");
    }
  }

  async function submitImport(event: FormEvent) {
    event.preventDefault();
    if (!content.trim()) {
      setImportError("Choose a file or paste its contents to import.");
      return;
    }
    if (format === "myvault" && !passphrase) {
      setImportError("Enter the backup passphrase. It is required to decrypt a MyVault backup.");
      return;
    }

    setImportBusy(true);
    setImportError(null);
    setImportResult(null);

    try {
      const summary = await api.vaultImport(
        format,
        content,
        format === "myvault" ? passphrase : undefined,
      );
      setImportResult(summary);
      setContent("");
      setFileName("");
      setPassphrase("");
      await onImported();
    } catch (err) {
      setImportError(toMessage(err));
    } finally {
      setImportBusy(false);
    }
  }

  async function submitEncryptedExport(event: FormEvent) {
    event.preventDefault();
    if (exportPassphrase.length < 8) {
      setExportError("Use at least 8 characters for the backup passphrase.");
      return;
    }
    if (exportPassphrase !== exportConfirm) {
      setExportError("The passphrases don’t match.");
      return;
    }

    setExportBusy(true);
    setExportError(null);
    setExportSuccess(false);

    try {
      const json = await api.vaultExportEncrypted(exportPassphrase);
      downloadFile(
        `myvault-backup-${new Date().toISOString().slice(0, 10)}.myvault`,
        json,
        "application/json",
      );
      setExportPassphrase("");
      setExportConfirm("");
      setExportSuccess(true);
    } catch (err) {
      setExportError(toMessage(err));
    } finally {
      setExportBusy(false);
    }
  }

  async function submitCsvExport() {
    if (!csvConfirmed) return;
    setCsvBusy(true);
    setCsvError(null);
    setCsvSuccess(false);

    try {
      const csv = await api.vaultExportCsv();
      downloadFile(
        `myvault-export-${new Date().toISOString().slice(0, 10)}.csv`,
        csv,
        "text/csv",
      );
      setCsvSuccess(true);
    } catch (err) {
      setCsvError(toMessage(err));
    } finally {
      setCsvBusy(false);
    }
  }

  return (
    <section className="settings-section" aria-labelledby="transfer-title">
      <div className="section-head">
        <div>
          <h2 id="transfer-title" className="section-title">
            Import and export
          </h2>
          <p className="settings-help">
            Bring items in from another password manager, or make a backup of this vault.
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Import or export">
          <button
            type="button"
            className="segmented-option"
            aria-pressed={activeTab === "import"}
            onClick={() => setActiveTab("import")}
          >
            Import
          </button>
          <button
            type="button"
            className="segmented-option"
            aria-pressed={activeTab === "export"}
            onClick={() => setActiveTab("export")}
          >
            Export
          </button>
        </div>
      </div>

      {activeTab === "import" && (
        <form className="form-stack" onSubmit={submitImport}>
          <div className="field">
            <label htmlFor="import-format">Source format</label>
            <select
              id="import-format"
              className="input"
              value={format}
              onChange={(e) => {
                setFormat(e.target.value as ImportFormat);
                setImportError(null);
                setImportResult(null);
              }}
            >
              <option value="myvault">MyVault backup (.myvault)</option>
              <option value="bitwarden">Bitwarden (JSON)</option>
              <option value="1password">1Password (CSV)</option>
            </select>
          </div>

          {format === "myvault" && (
            <div className="field">
              <label htmlFor="import-passphrase">Backup passphrase</label>
              <input
                id="import-passphrase"
                className="input"
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              <p className="hint">The passphrase you chose when you made the backup.</p>
            </div>
          )}

          <div className="field">
            <label htmlFor="import-file">File</label>
            <input
              id="import-file"
              className="input file-input"
              type="file"
              accept={format === "1password" ? ".csv,text/csv" : ".json,.myvault,application/json"}
              onChange={handleFileChange}
            />
            {fileName && <p className="hint">Loaded {fileName}</p>}
          </div>

          <div className="field">
            <label htmlFor="import-paste">Or paste content</label>
            <textarea
              id="import-paste"
              className="textarea"
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Paste the JSON or CSV here"
            />
          </div>

          {importError && <ErrorText>{importError}</ErrorText>}
          {importResult && (
            <p className="success-text" role="status">
              Imported {importResult.total} item{importResult.total === 1 ? "" : "s"}:{" "}
              {importResult.logins} logins, {importResult.notes} notes, {importResult.cards} cards,{" "}
              {importResult.ssh_keys} SSH keys and {importResult.ssh_hosts} servers.
              {importResult.folders > 0 &&
                ` ${importResult.folders} folder${importResult.folders === 1 ? "" : "s"} created.`}
            </p>
          )}

          <div className="form-actions">
            <Button variant="primary" type="submit" disabled={importBusy || !content.trim()}>
              {importBusy ? "Importing…" : "Import items"}
            </Button>
          </div>
        </form>
      )}

      {activeTab === "export" && (
        <div className="form-stack">
          <div className="notice" role="note">
            <Icon name="attach" />
            <p>
              Attached files aren’t part of a backup or a CSV. They stay in your account and keep syncing between
              your devices, so keep the files themselves somewhere safe too if you need copies.
            </p>
          </div>
          <form className="form-card" onSubmit={submitEncryptedExport}>
            <h3 className="card-title">Encrypted backup (.myvault)</h3>
            <p className="settings-help">
              Every item, including SSH keys and servers, encrypted with a passphrase you choose. Use
              this for backups.
            </p>
            <div className="field">
              <label htmlFor="export-passphrase">Backup passphrase</label>
              <input
                id="export-passphrase"
                className="input"
                type="password"
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
              />
              <p className="hint">At least 8 characters. You need it to restore the backup.</p>
            </div>
            <div className="field">
              <label htmlFor="export-confirm">Confirm passphrase</label>
              <input
                id="export-confirm"
                className="input"
                type="password"
                value={exportConfirm}
                onChange={(e) => setExportConfirm(e.target.value)}
              />
            </div>
            {exportError && <ErrorText>{exportError}</ErrorText>}
            {exportSuccess && (
              <p className="success-text" role="status">
                Encrypted backup downloaded.
              </p>
            )}
            <div className="form-actions">
              <Button
                variant="primary"
                type="submit"
                disabled={exportBusy || exportPassphrase.length < 8 || exportPassphrase !== exportConfirm}
              >
                {exportBusy ? "Exporting…" : "Download encrypted backup"}
              </Button>
            </div>
          </form>

          <div className="form-card">
            <h3 className="card-title">Plaintext CSV export</h3>
            <div className="notice notice-warn">
              <Icon name="alert" />
              <p>
                The file holds every password, note and username in plain text. Anyone who opens it
                can read them. Delete it once you’ve imported it elsewhere.
              </p>
            </div>
            <label className="checkbox">
              <input type="checkbox" checked={csvConfirmed} onChange={(e) => setCsvConfirmed(e.target.checked)} />
              <span>I understand this file will contain unencrypted secrets.</span>
            </label>
            {csvError && <ErrorText>{csvError}</ErrorText>}
            {csvSuccess && (
              <p className="success-text" role="status">
                CSV export downloaded.
              </p>
            )}
            <div className="form-actions">
              <Button
                variant="danger"
                disabled={csvBusy || !csvConfirmed}
                onClick={submitCsvExport}
              >
                {csvBusy ? "Exporting…" : "Export plaintext CSV"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
