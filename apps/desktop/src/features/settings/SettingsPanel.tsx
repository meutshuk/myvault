import { useState } from "react";
import type { Settings } from "../../lib/ipc";
import { RecoveryKitCard } from "../recovery/RecoveryKitCard";
import { LeakCheckSetting } from "../security/LeakCheckSetting";
import { ChangePassword } from "./ChangePassword";
import { ErrorText } from "../../components/ErrorText";
import { isAndroid } from "../../lib/platform";
import { UpdateSettings } from "../update/UpdateSettings";

type Props = {
  settings: Settings;
  onSave: (settings: Settings) => Promise<void>;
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

const BACKGROUND_LOCK_CHOICES = [
  { value: 1, label: "Right away" },
  { value: 60, label: "After 1 minute" },
  { value: 300, label: "After 5 minutes" },
  { value: 900, label: "After 15 minutes" },
  { value: 0, label: "Never" },
];

type NumericKey = "auto_lock_secs" | "clipboard_clear_secs" | "auto_sync_secs" | "background_lock_secs";

type Row = {
  key: NumericKey;
  label: string;
  help: string;
  choices: { value: number; label: string }[];
};

const ROWS: Row[] = [
  {
    key: "auto_lock_secs",
    label: "Lock when idle",
    help: "Locking clears keys from memory and ends SSH sessions.",
    choices: AUTO_LOCK_CHOICES,
  },
  {
    key: "clipboard_clear_secs",
    label: "Clear copied secrets",
    help: "The clipboard is cleared if it still holds what you copied.",
    choices: CLIPBOARD_CHOICES,
  },
  {
    key: "auto_sync_secs",
    label: "Sync automatically",
    help: "Sends your changes and fetches changes from your other devices.",
    choices: AUTO_SYNC_CHOICES,
  },
];

/** Phone only: the screen turning off locks the vault whatever this says. */
const BACKGROUND_ROW: Row = {
  key: "background_lock_secs",
  label: "Lock when you leave the app",
  help: "Counts from when MyVault goes out of sight. The vault always locks when the screen turns off.",
  choices: BACKGROUND_LOCK_CHOICES,
};

/** Security settings. Each change is saved as soon as it is made. */
export function SettingsPanel({ settings, onSave }: Props) {
  const [values, setValues] = useState<Settings>(settings);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function change(patch: Partial<Settings>) {
    const previous = values;
    const next = { ...values, ...patch };
    setValues(next);
    setStatus("saving");
    try {
      await onSave(next);
      setStatus("saved");
    } catch {
      setValues(previous);
      setStatus("error");
    }
  }

  return (
    <section className="settings-section" aria-labelledby="security-title">
      <h2 id="security-title" className="section-title">
        Security
      </h2>
      <div className="settings-rows">
        {(isAndroid() ? [ROWS[0], BACKGROUND_ROW, ...ROWS.slice(1)] : ROWS).map((row) => (
          <div key={row.key} className="settings-row">
            <div>
              <label className="settings-label" htmlFor={`setting-${row.key}`}>
                {row.label}
              </label>
              <p className="settings-help">{row.help}</p>
            </div>
            <select
              id={`setting-${row.key}`}
              className="input"
              value={values[row.key]}
              onChange={(event) => void change({ [row.key]: Number(event.target.value) })}
            >
              {row.choices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </div>
        ))}
        <LeakCheckSetting />
      </div>
      <p className="settings-status" role="status">
        {status === "saving" && "Saving…"}
        {status === "saved" && "Saved"}
        {status === "error" && (
          <ErrorText as="span">Couldn’t save that change. The previous setting is still in use.</ErrorText>
        )}
      </p>
      <RecoveryKitCard />
      <ChangePassword />
      {!isAndroid() && (
        <section className="settings-subsection" aria-labelledby="updates-title">
          <h3 id="updates-title" className="settings-subsection-title">
            Updates
          </h3>
          <UpdateSettings
            autoCheck={values.auto_update_check}
            onAutoCheckChange={(value) => void change({ auto_update_check: value })}
          />
        </section>
      )}
    </section>
  );
}
