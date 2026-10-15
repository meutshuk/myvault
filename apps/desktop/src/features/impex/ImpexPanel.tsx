import { useState, type ChangeEvent, type FormEvent } from "react";
import { api, toMessage, type ImportSummary } from "../../lib/ipc";

type Props = {
  onImported: () => Promise<void> | void;
  onClose: () => void;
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

export function ImpexPanel({ onImported, onClose }: Props) {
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
      setImportError("Could not read selected file.");
    }
  }

  async function submitImport(event: FormEvent) {
    event.preventDefault();
    if (!content.trim()) {
      setImportError("Please select a file or paste file content to import.");
      return;
    }
    if (format === "myvault" && !passphrase) {
      setImportError("Passphrase is required to decrypt the MyVault backup.");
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
      setExportError("Backup passphrase must be at least 8 characters.");
      return;
    }
    if (exportPassphrase !== exportConfirm) {
      setExportError("Passphrases do not match.");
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
    <div className="settings">
      <div className="detail-head">
        <div>
          <h2 className="detail-title">Import & Export</h2>
          <p className="detail-kind">Backup your data or import from other password managers.</p>
        </div>
        <div className="segmented">
          <button
            type="button"
            className="segmented-option"
            aria-selected={activeTab === "import"}
            onClick={() => setActiveTab("import")}
          >
            Import
          </button>
          <button
            type="button"
            className="segmented-option"
            aria-selected={activeTab === "export"}
            onClick={() => setActiveTab("export")}
          >
            Export
          </button>
        </div>
      </div>

      {activeTab === "import" && (
        <form className="lock-form" onSubmit={submitImport}>
          <div className="settings-row">
            <div>
              <label htmlFor="import-format" className="settings-label">Source format</label>
              <div className="settings-help">Select the format of the export file.</div>
            </div>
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
              <option value="myvault">MyVault Backup (.myvault)</option>
              <option value="bitwarden">Bitwarden (JSON)</option>
              <option value="1password">1Password (CSV)</option>
            </select>
          </div>

          {format === "myvault" && (
            <div className="settings-row">
              <div>
                <label htmlFor="import-passphrase" className="settings-label">Backup passphrase</label>
                <div className="settings-help">The passphrase used when the backup was created.</div>
              </div>
              <input
                id="import-passphrase"
                className="input"
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter backup passphrase"
              />
            </div>
          )}

          <div className="settings-row">
            <div>
              <label htmlFor="import-file" className="settings-label">Select file</label>
              <div className="settings-help">
                {fileName ? `Loaded: ${fileName}` : "Choose export file from your computer."}
              </div>
            </div>
            <input
              id="import-file"
              className="input"
              type="file"
              accept={format === "1password" ? ".csv,text/csv" : ".json,.myvault,application/json"}
              onChange={handleFileChange}
            />
          </div>

          <div className="settings-row">
            <div>
              <label htmlFor="import-paste" className="settings-label">Or paste content</label>
              <div className="settings-help">Paste raw JSON or CSV text if preferred.</div>
            </div>
            <textarea
              id="import-paste"
              className="input mono"
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Paste file content here..."
            />
          </div>

          {importError && <p className="error-text">{importError}</p>}
          {importResult && (
            <p className="copy-note">
              Successfully imported {importResult.total} item{importResult.total === 1 ? "" : "s"} (
              {importResult.logins} logins, {importResult.notes} notes, {importResult.ssh_keys} SSH keys,{" "}
              {importResult.ssh_hosts} SSH hosts).
            </p>
          )}

          <div className="editor-actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={importBusy || !content.trim()}
            >
              {importBusy ? "Importing…" : "Import items"}
            </button>
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              Done
            </button>
          </div>
        </form>
      )}

      {activeTab === "export" && (
        <div className="settings">
          <form className="lock-form" onSubmit={submitEncryptedExport}>
            <h3 className="detail-title" style={{ fontSize: "var(--text-base)" }}>
              Encrypted Backup (.myvault)
            </h3>
            <p className="hint">
              Exports all vault items (logins, secure notes, SSH keys, SSH hosts) encrypted with a
              passphrase. Recommended for backups.
            </p>

            <div className="settings-row">
              <div>
                <label htmlFor="export-passphrase" className="settings-label">Backup passphrase</label>
                <div className="settings-help">Minimum 8 characters. You will need this to restore.</div>
              </div>
              <input
                id="export-passphrase"
                className="input"
                type="password"
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
                placeholder="Passphrase"
              />
            </div>

            <div className="settings-row">
              <div>
                <label htmlFor="export-confirm" className="settings-label">Confirm passphrase</label>
              </div>
              <input
                id="export-confirm"
                className="input"
                type="password"
                value={exportConfirm}
                onChange={(e) => setExportConfirm(e.target.value)}
                placeholder="Confirm passphrase"
              />
            </div>

            {exportError && <p className="error-text">{exportError}</p>}
            {exportSuccess && <p className="copy-note">Encrypted backup downloaded.</p>}

            <div className="editor-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={exportBusy || exportPassphrase.length < 8 || exportPassphrase !== exportConfirm}
              >
                {exportBusy ? "Exporting…" : "Download Encrypted Backup"}
              </button>
            </div>
          </form>

          <hr style={{ border: "none", borderTop: "1px solid var(--line)", margin: "var(--space-5) 0" }} />

          <div className="lock-form">
            <h3 className="detail-title" style={{ fontSize: "var(--text-base)", color: "var(--warn)" }}>
              Plaintext CSV Export
            </h3>
            <p className="modal-warning">
              Warning: A plaintext CSV export contains all your passwords, notes, and usernames in clear text.
              Anyone with access to the file can read your secrets.
            </p>

            <label className="checkbox" style={{ margin: "var(--space-3) 0" }}>
              <input
                type="checkbox"
                checked={csvConfirmed}
                onChange={(e) => setCsvConfirmed(e.target.checked)}
              />
              <span>I understand that this file will contain unencrypted secrets.</span>
            </label>

            {csvError && <p className="error-text">{csvError}</p>}
            {csvSuccess && <p className="copy-note">CSV export downloaded.</p>}

            <div className="editor-actions">
              <button
                type="button"
                className="btn"
                style={{ borderColor: "var(--warn)", color: "var(--warn)" }}
                disabled={csvBusy || !csvConfirmed}
                onClick={submitCsvExport}
              >
                {csvBusy ? "Exporting…" : "Export Plaintext CSV"}
              </button>
              <button type="button" className="btn btn-quiet" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
