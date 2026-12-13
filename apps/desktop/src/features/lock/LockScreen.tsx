import { useEffect, useState, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { PasswordField } from "../../components/PasswordField";
import { formatDuration } from "../../lib/format";
import { api, toMessage, type SyncStatus } from "../../lib/ipc";
import { SignOutConfirm } from "../sync/SignOutConfirm";
import "./auth.css";

type Props = {
  onUnlocked: () => void;
  /** Why the vault locked, when it happened in this run of the app. */
  lockReason?: "idle" | "manual" | null;
  autoLockSecs?: number;
};

function serverHost(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function LockScreen({ onUnlocked, lockReason = null, autoLockSecs }: Props) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<SyncStatus | null>(null);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const canSubmit = password.length > 0 && !busy;

  useEffect(() => {
    let active = true;
    api
      .syncStatus()
      .then((status) => {
        if (active) setAccount(status);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await api.vaultUnlock(password);
      setPassword("");
      onUnlocked();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await api.accountLogout();
    } catch (err) {
      setError(toMessage(err));
      setConfirmingSignOut(false);
    } finally {
      setSigningOut(false);
    }
  }

  const configured = account?.configured ?? false;

  return (
    <div className="auth-screen">
      <main className="auth-panel">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">
            <Icon name="lock" strokeWidth={2} />
          </span>
          <span className="brand-name">MyVault</span>
        </div>

        <div>
          <h1 className="auth-title">Unlock your vault</h1>
          {configured && account?.email && (
            <p className="auth-sub">
              {account.email}
              {account.server_url ? ` on ${serverHost(account.server_url)}` : ""}
            </p>
          )}
        </div>

        {lockReason === "idle" && (
          <p className="notice auth-reason" role="status">
            <Icon name="lock" />
            {autoLockSecs
              ? `Locked after ${formatDuration(autoLockSecs)} idle. Any open SSH sessions were ended.`
              : "Locked after a period of inactivity. Any open SSH sessions were ended."}
          </p>
        )}

        <form className="auth-form" onSubmit={submit}>
          <PasswordField
            id="master-password"
            label="Master password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            autoFocus
            large
          />
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <button className="btn btn-primary btn-large" type="submit" disabled={!canSubmit}>
            {busy ? "Unlocking…" : "Unlock"}
          </button>
        </form>

        <div className="auth-foot">
          <button type="button" className="btn-link btn-link-danger" onClick={() => setConfirmingSignOut(true)}>
            {configured ? "Sign out and remove this device’s copy…" : "Remove this vault from this device…"}
          </button>
        </div>
      </main>

      {confirmingSignOut && (
        <SignOutConfirm
          status={account}
          busy={signingOut}
          onConfirm={() => void signOut()}
          onCancel={() => setConfirmingSignOut(false)}
        />
      )}
    </div>
  );
}
