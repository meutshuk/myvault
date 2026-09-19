import { useState, type FormEvent } from "react";
import type { Settings } from "../../lib/ipc";

type Props = {
  settings: Settings;
  onSave: (settings: Settings) => Promise<void>;
  onClose: () => void;
};

const AUTO_LOCK_CHOICES = [
  { value: 60, label: "After 1 minute" },
  { value: 300, label: "After 5 minutes" },
  { value: 900, label: "After 15 minutes" },
  { value: 1800, label: "After 30 minutes" },
  { value: 3600, label: "After 1 hour" },
];

const CLIPBOARD_CHOICES = [
  { value: 15, label: "After 15 seconds" },
  { value: 30, label: "After 30 seconds" },
  { value: 45, label: "After 45 seconds" },
  { value: 60, label: "After 1 minute" },
  { value: 120, label: "After 2 minutes" },
];

const AUTO_SYNC_CHOICES = [
  { value: 0, label: "Off" },
  { value: 30, label: "Every 30 seconds" },
  { value: 60, label: "Every minute" },
  { value: 300, label: "Every 5 minutes" },
  { value: 900, label: "Every 15 minutes" },
];

export function SettingsPanel({ settings, onSave, onClose }: Props) {
  const [autoLock, setAutoLock] = useState(settings.auto_lock_secs);
  const [clipboard, setClipboard] = useState(settings.clipboard_clear_secs);
  const [autoSync, setAutoSync] = useState(settings.auto_sync_secs);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await onSave({
        auto_lock_secs: autoLock,
        clipboard_clear_secs: clipboard,
        auto_sync_secs: autoSync,
      });
      setSaved(true);
    } catch {
      setError("Could not save settings.");
    }
  }

  return (
    <form className="settings" onSubmit={submit}>
      <h2 className="detail-title">Settings</h2>

      <div className="settings-row">
        <div>
          <div className="settings-label">Lock when idle</div>
          <div className="settings-help">
            Locking wipes keys from memory and ends SSH sessions.
          </div>
        </div>
        <select
          className="input"
          aria-label="Lock when idle"
          value={autoLock}
          onChange={(event) => {
            setAutoLock(Number(event.target.value));
            setSaved(false);
          }}
        >
          {AUTO_LOCK_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-label">Clear clipboard</div>
          <div className="settings-help">
            Copied secrets are cleared if the clipboard still holds them.
          </div>
        </div>
        <select
          className="input"
          aria-label="Clear clipboard"
          value={clipboard}
          onChange={(event) => {
            setClipboard(Number(event.target.value));
            setSaved(false);
          }}
        >
          {CLIPBOARD_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </div>

      {error && <p className="error-text">{error}</p>}

      <div className="settings-row">
        <div>
          <div className="settings-label">Sync automatically</div>
          <div className="settings-help">
            Pushes local changes and pulls updates from your other devices.
          </div>
        </div>
        <select
          className="input"
          aria-label="Sync automatically"
          value={autoSync}
          onChange={(event) => {
            setAutoSync(Number(event.target.value));
            setSaved(false);
          }}
        >
          {AUTO_SYNC_CHOICES.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </div>

      <div className="editor-actions">
        <button type="submit" className="btn btn-primary">
          Save settings
        </button>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          Close
        </button>
        {saved && <span className="copy-note">Saved.</span>}
      </div>
    </form>
  );
}
