import { useEffect, useState } from "react";

import { api, toMessage, type SyncDevice, type SyncStatus } from "../../lib/ipc";

type Props = {
  onClose: () => void;
};

export function AccountPanel({ onClose }: Props) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [devices, setDevices] = useState<SyncDevice[]>([]);
  const [serverUrl, setServerUrl] = useState("https://");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"register" | "login" | "sync" | null>(null);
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

  const canSubmit = serverUrl.trim().length > 0 && email.trim().length > 0 && password.length > 0;

  async function register() {
    setBusy("register");
    setError(null);
    setMessage(null);
    try {
      setStatus(await api.accountRegister(serverUrl.trim(), email.trim(), password));
      setPassword("");
      setMessage("Account created. This device can now sync.");
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function login() {
    setBusy("login");
    setError(null);
    setMessage(null);
    try {
      setStatus(await api.accountLogin(serverUrl.trim(), email.trim(), password));
      setPassword("");
      setMessage("Signed in.");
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
      setStatus({ configured: false, server_url: null, email: null, device_id: null });
      setDevices([]);
      setMessage("Signed out on this device.");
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

          <h3 className="editor-section-label">Devices</h3>
          <div className="trusted-keys">
            {devices.map((device) => (
              <div key={device.id} className="trusted-key">
                <span>
                  {device.name}
                  {device.revoked ? " (revoked)" : ""}
                </span>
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
            ))}
          </div>
        </>
      ) : (
        <>
          <label htmlFor="sync-server">Server URL</label>
          <input
            id="sync-server"
            className="input"
            value={serverUrl}
            onChange={(event) => setServerUrl(event.target.value)}
          />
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
          <div className="editor-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={register}
              disabled={!canSubmit || busy !== null}
            >
              {busy === "register" ? "Creating…" : "Create account"}
            </button>
            <button
              type="button"
              className="btn"
              onClick={login}
              disabled={!canSubmit || busy !== null}
            >
              {busy === "login" ? "Signing in…" : "Log in"}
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
