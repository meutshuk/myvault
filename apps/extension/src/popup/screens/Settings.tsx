import { useEffect, useState } from "react";
import { browser } from "wxt/browser";

import { SYNC_URL } from "../../background/config";
import { Button } from "../../ui";
import { send, type Settings as SettingsData, type Status, type SyncReport } from "../ipc";

const AUTO_LOCK: { minutes: number; label: string }[] = [
  { minutes: 1, label: "1 minute" },
  { minutes: 5, label: "5 minutes" },
  { minutes: 15, label: "15 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 0, label: "When the browser closes" },
];

const MATCH: { mode: SettingsData["matchMode"]; label: string; help: string }[] = [
  { mode: "base_domain", label: "Same site", help: "amazon.com also matches console.aws.amazon.com" },
  { mode: "host", label: "Same host", help: "Only the exact host name" },
  { mode: "exact", label: "Exact address", help: "Host and path must be identical" },
];

function syncLine(status: Status["sync"], now = Date.now()): string {
  if (status.offline) return status.pending > 0 ? `Offline · ${status.pending} change${status.pending === 1 ? "" : "s"} waiting` : "Offline";
  if (status.pending > 0) return `${status.pending} change${status.pending === 1 ? "" : "s"} waiting to sync`;
  if (!status.lastSyncedAt) return "Not synced yet";
  const seconds = Math.max(0, Math.round((now - status.lastSyncedAt) / 1000));
  return seconds < 60 ? "Synced just now" : `Synced ${Math.round(seconds / 60)} min ago`;
}

export function Settings({ status, onChange }: { status: Status; onChange: () => void }) {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [sync, setSync] = useState(status.sync);
  const [syncing, setSyncing] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);

  useEffect(() => {
    let live = true;
    send<SettingsData>({ type: "get_settings" })
      .then((next) => live && setSettings(next))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  async function change(patch: Partial<SettingsData>) {
    const next = await send<SettingsData>({ type: "set_settings", settings: patch }).catch(() => null);
    if (next) setSettings(next);
  }

  async function syncNow() {
    setSyncing(true);
    try {
      await send<SyncReport>({ type: "sync_now" });
    } catch (error) {
      if (error instanceof Error && error.message === "revoked") onChange();
    }
    setSync(await send<Status["sync"]>({ type: "sync_status" }).catch(() => sync));
    setSyncing(false);
  }

  async function signOut() {
    await send({ type: "sign_out" }).catch(() => {});
    onChange();
  }

  if (!settings) return null;
  return (
    <>
      <section className="mv-card mv-stack" aria-label="Security">
        <div className="mv-section-head">
          <span>Security</span>
        </div>
        <label className="mv-field">
          <span className="mv-field-label">Lock the vault after</span>
          <select
            className="mv-select mv-select-wide"
            value={settings.autoLockMinutes}
            onChange={(event) => change({ autoLockMinutes: Number(event.target.value) })}
          >
            {AUTO_LOCK.map((option) => (
              <option key={option.minutes} value={option.minutes}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="mv-check">
          <span>Lock when the computer locks</span>
          <input type="checkbox" checked={settings.lockOnSystemLock} onChange={(event) => change({ lockOnSystemLock: event.target.checked })} />
        </label>
      </section>

      <section className="mv-card mv-stack" aria-label="Matching">
        <div className="mv-section-head">
          <span>Match logins to pages</span>
        </div>
        {MATCH.map((option) => (
          <label key={option.mode} className="mv-radio">
            <input type="radio" name="match" checked={settings.matchMode === option.mode} onChange={() => change({ matchMode: option.mode })} />
            <span>
              {option.label}
              <small>{option.help}</small>
            </span>
          </label>
        ))}
      </section>

      <section className="mv-card mv-stack" aria-label="Saving">
        <div className="mv-section-head">
          <span>Saving logins</span>
        </div>
        <label className="mv-check">
          <span>Offer to save and update logins</span>
          <input type="checkbox" checked={settings.offerToSave} onChange={(event) => change({ offerToSave: event.target.checked })} />
        </label>
        {settings.neverSave.length > 0 ? (
          <ul className="mv-never" aria-label="Sites never offered">
            {settings.neverSave.map((site) => (
              <li key={site}>
                <span className="mono">{site}</span>
                <button type="button" className="mv-link-inline" onClick={() => change({ neverSave: settings.neverSave.filter((other) => other !== site) })}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="mv-card mv-stack" aria-label="Account">
        <div className="mv-section-head">
          <span>Account</span>
        </div>
        <p className="mv-account">{status.email}</p>
        <div className="mv-syncline">
          <span role="status">{syncing ? "Syncing…" : syncLine(sync)}</span>
          <Button variant="secondary" compact icon="sync" onClick={syncNow} disabled={syncing}>
            Sync now
          </Button>
        </div>
        {confirmOut ? (
          <div className="mv-confirm" role="alertdialog" aria-label="Sign out?">
            <p>Sign out of this browser? Your vault stays safe on the server and your other devices. Changes not yet synced here are lost.</p>
            <div className="mv-chips">
              <Button variant="secondary" onClick={() => setConfirmOut(false)}>
                Cancel
              </Button>
              <Button variant="danger" icon="logout" onClick={signOut}>
                Sign out
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" icon="logout" onClick={() => setConfirmOut(true)}>
            Sign out
          </Button>
        )}
        <a className="mv-link-inline" href={`${SYNC_URL}/delete-account`} target="_blank" rel="noreferrer">
          Delete account
        </a>
      </section>

      <p className="mv-note">MyVault extension {browser.runtime.getManifest().version}</p>
    </>
  );
}
