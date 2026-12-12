import { useEffect, useState } from "react";

import { api, toMessage, type SyncDevice, type SyncStatus } from "../../lib/ipc";

type Props = {
  onClose: () => void;
};

export function AccountPanel({ onClose }: Props) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [devices, setDevices] = useState<SyncDevice[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [passwordHint, setPasswordHint] = useState("");
  const [needsVerification, setNeedsVerification] = useState(false);
  const [busy, setBusy] = useState<"connect" | "code" | "sync" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .syncStatus()
      .then((loaded) => {
        if (active) setStatus(loaded);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!status?.configured) return;
    let active = true;
    api
      .syncDevices()
      .then((loaded) => {
        if (active) setDevices(loaded);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [status?.configured]);

  const canSubmit =
    email.trim().length > 0 &&
    password.length > 0 &&
    (!needsVerification || verificationToken.trim().length > 0);

  async function connect() {
    setBusy("connect");
    setError(null);
    setMessage(null);
    try {
      const result = await api.accountConnect(
        email.trim(),
        password,
        needsVerification ? verificationToken.trim() : undefined,
        needsVerification ? passwordHint.trim() || undefined : undefined,
      );
      if (result.verification_required) {
        setNeedsVerification(true);
        setMessage("Check your email for a verification code, then enter it below.");
        return;
      }
      setStatus(result.status);
      setPassword("");
      setVerificationToken("");
      setPasswordHint("");
      setNeedsVerification(false);
      setMessage(
        result.created
          ? "Account created. This device can now sync."
          : "Signed in. This device can now sync.",
      );
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function requestCode() {
    setBusy("code");
    setError(null);
    setMessage(null);
    try {
      await api.accountRequestVerification(email.trim());
      setNeedsVerification(true);
      setMessage("Verification code sent. Check your email.");
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function syncNow() {
    setBusy("sync");
    setError(null);
    setMessage(null);
    try {
      const report = await api.syncNow();
      setMessage(
        `Pushed ${report.pushed}, pulled ${report.pulled}, conflicts ${report.conflicts}.`,
      );
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function logout() {
    setError(null);
    setMessage(null);
    try {
      await api.accountLogout();
      setStatus({
        configured: false,
        server_url: null,
        email: null,
        device_id: null,
        pending_changes: 0,
      });
      setDevices([]);
      onClose();
    } catch (err) {
      setError(toMessage(err));
    }
  }

  async function revoke(deviceId: string) {
    setError(null);
    try {
      await api.syncRevokeDevice(deviceId);
      setDevices((current) =>
        current.map((device) =>
          device.id === deviceId ? { ...device, revoked: true } : device,
        ),
      );
    } catch (err) {
      setError(toMessage(err));
    }
  }

  return (
    <div className="settings">
      <h2 className="detail-title">Account and sync</h2>
      <p className="hint">
        The server stores only ciphertext. Your master password and vault key never leave this
        device.
      </p>

      {status?.configured ? (
        <>
          <div className="settings-row">
            <div>
              <div className="settings-label">Server</div>
              <div className="settings-help">{status.server_url}</div>
            </div>
            <span className="mono">{status.email}</span>
          </div>

          <div className="editor-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={syncNow}
              disabled={busy !== null}
            >
              {busy === "sync" ? "Syncing…" : "Sync now"}
            </button>
            <button type="button" className="btn btn-quiet" onClick={logout}>
              Sign out
            </button>
          </div>

          <h3 className="editor-section-label">Devices ({devices.length})</h3>
          <div className="device-list">
            {devices.map((device) => {
              const isCurrent = status?.device_id === device.id;
              return (
                <div key={device.id} className="device-card">
                  <div className="device-card-header">
                    <div className="device-card-title">
                      <span className="device-card-icon" aria-hidden="true">💻</span>
                      <span>{device.name}</span>
                      {isCurrent && <span className="device-badge device-badge-current">This device</span>}
                      {device.revoked && <span className="device-badge device-badge-revoked">(revoked)</span>}
                    </div>
                    {!device.revoked && (
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() => revoke(device.id)}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                  <div className="device-card-meta">
                    {device.ip_address && (
                      <span>
                        <strong>IP:</strong> {device.ip_address}
                      </span>
                    )}
                    <span>
                      <strong>Last active:</strong> {formatRelativeTime(device.last_seen_at)}
                    </span>
                    <span>
                      <strong>Added:</strong> {formatDate(device.created_at)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <p className="hint">
            Enter your email and master password. New here? An account is created automatically.
          </p>
          <label htmlFor="sync-email">Email</label>
          <input
            id="sync-email"
            className="input"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <label htmlFor="sync-password">Master password</label>
          <input
            id="sync-password"
            className="input"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {needsVerification && (
            <>
              <label htmlFor="sync-code">Verification code</label>
              <input
                id="sync-code"
                className="input"
                value={verificationToken}
                onChange={(event) => setVerificationToken(event.target.value)}
              />
              <label htmlFor="sync-hint">Password hint (optional)</label>
              <input
                id="sync-hint"
                className="input"
                value={passwordHint}
                onChange={(event) => setPasswordHint(event.target.value)}
              />
            </>
          )}
          <div className="editor-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={connect}
              disabled={!canSubmit || busy !== null}
            >
              {busy === "connect"
                ? "Connecting…"
                : needsVerification
                  ? "Verify and create account"
                  : "Sign in"}
            </button>
            <button
              type="button"
              className="btn"
              onClick={requestCode}
              disabled={email.trim().length === 0 || busy !== null}
            >
              {busy === "code" ? "Sending…" : "Email me a code"}
            </button>
          </div>
        </>
      )}

      {message && <p className="copy-note">{message}</p>}
      {error && <p className="error-text">{error}</p>}

      <div className="editor-actions">
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

function formatRelativeTime(dateStr: string): string {
  try {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;
    const now = new Date();
    const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
    if (diffSec < 0) return "Just now";
    if (diffSec < 60) return "Just now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return dateStr;
  }
}

function formatDate(dateStr: string): string {
  try {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return dateStr;
  }
}

