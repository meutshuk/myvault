import { useEffect, useState } from "react";

import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { Tag } from "../../components/Tag";
import { TextField } from "../../components/Field";
import { formatDate, formatRelative } from "../../lib/format";
import { api, toMessage, type SyncDevice, type SyncStatus } from "../../lib/ipc";
import { DeleteAccountConfirm } from "./DeleteAccountConfirm";
import { SignOutConfirm } from "./SignOutConfirm";

type Props = {
  /** Called after anything that changes what the sidebar shows about sync. */
  onChanged?: () => void;
};

export function AccountPanel({ onChanged }: Props) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [devices, setDevices] = useState<SyncDevice[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verificationToken, setVerificationToken] = useState("");
  const [passwordHint, setPasswordHint] = useState("");
  const [needsVerification, setNeedsVerification] = useState(false);
  const [busy, setBusy] = useState<"connect" | "code" | "sync" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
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
      onChanged?.();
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
        `Synced. Pushed ${report.pushed}, pulled ${report.pulled}, conflicts ${report.conflicts}.`,
      );
      onChanged?.();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function openSignOut() {
    // Re-read the status so the warning counts changes made since this page opened.
    try {
      setStatus(await api.syncStatus());
    } catch {
      // Keep the status already shown.
    }
    setConfirmingSignOut(true);
  }

  function accountGone() {
    setStatus({
      configured: false,
      server_url: null,
      email: null,
      device_id: null,
      pending_changes: 0,
      pending_uploads: 0,
    });
    setDevices([]);
    onChanged?.();
  }

  async function logout() {
    setError(null);
    setMessage(null);
    setSigningOut(true);
    try {
      await api.accountLogout();
      accountGone();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setSigningOut(false);
      setConfirmingSignOut(false);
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
    <section className="settings-section" aria-labelledby="account-title">
      <h2 id="account-title" className="section-title">
        Account and devices
      </h2>
      <p className="settings-help">
        The server only ever stores encrypted data. Your master password and vault key stay on your
        devices.
      </p>

      {status?.configured ? (
        <>
          <div className="account-card">
            <span className="account-avatar" aria-hidden="true">
              {(status.email ?? "?").charAt(0).toUpperCase()}
            </span>
            <span className="account-text">
              <span className="account-email">{status.email}</span>
              <span className="settings-help">Syncs with {status.server_url}</span>
            </span>
            <span className="account-actions">
              <Button onClick={syncNow} disabled={busy !== null}>
                <Icon name="sync" />
                {busy === "sync" ? "Syncing…" : "Sync now"}
              </Button>
              <Button variant="danger" onClick={() => void openSignOut()}>
                Sign out
              </Button>
            </span>
          </div>

          <h3 className="card-title">
            Devices <span className="muted">({devices.length})</span>
          </h3>
          <ul className="device-list">
            {devices.map((device) => {
              const isCurrent = status?.device_id === device.id;
              return (
                <li key={device.id} className={`device-row${device.revoked ? " is-revoked" : ""}`}>
                  <span className="device-icon" aria-hidden="true">
                    <Icon name="device" />
                  </span>
                  <span className="device-text">
                    <span className="device-name">
                      {device.name}
                      {isCurrent && <Tag tone="trust">This device</Tag>}
                      {device.revoked && <Tag tone="danger">Revoked</Tag>}
                    </span>
                    <span className="settings-help">
                      Last active {formatRelative(device.last_seen_at)}. Added {formatDate(device.created_at)}
                      {device.ip_address ? `, from ${device.ip_address}` : ""}.
                    </span>
                  </span>
                  {!device.revoked && !isCurrent && (
                    <Button
                      variant="danger"
                      onClick={() => revoke(device.id)}
                      aria-label={`Revoke ${device.name}`}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="settings-subsection">
            <h3 className="settings-subsection-title">Delete account</h3>
            <p className="settings-help">
              Deletes your account and everything the server holds for it. This can’t be undone.
            </p>
            <div className="form-actions">
              <Button variant="danger" onClick={() => setConfirmingDelete(true)}>
                Delete account
              </Button>
            </div>
          </div>
        </>
      ) : (
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit && busy === null) void connect();
          }}
        >
          <p className="settings-help">
            Sign in to sync this vault. If there’s no account for this email yet, one is created.
          </p>
          <TextField
            id="sync-email"
            label="Email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <TextField
            id="sync-password"
            label="Master password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {needsVerification && (
            <>
              <TextField
                id="sync-code"
                label="Verification code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={verificationToken}
                onChange={(event) => setVerificationToken(event.target.value)}
              />
              <TextField
                id="sync-hint"
                label="Password hint (optional)"
                value={passwordHint}
                onChange={(event) => setPasswordHint(event.target.value)}
              />
            </>
          )}
          <div className="form-actions">
            <Button variant="primary" type="submit" disabled={!canSubmit || busy !== null}>
              {busy === "connect"
                ? "Connecting…"
                : needsVerification
                  ? "Verify and create account"
                  : "Sign in"}
            </Button>
            <Button
              onClick={requestCode}
              disabled={email.trim().length === 0 || busy !== null}
            >
              {busy === "code" ? "Sending…" : "Email me a code"}
            </Button>
          </div>
        </form>
      )}

      {message && (
        <p className="success-text" role="status">
          {message}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}

      {confirmingSignOut && (
        <SignOutConfirm
          status={status}
          busy={signingOut}
          onConfirm={() => void logout()}
          onCancel={() => setConfirmingSignOut(false)}
        />
      )}
      {confirmingDelete && (
        <DeleteAccountConfirm
          email={status?.email ?? ""}
          onDeleted={() => {
            setConfirmingDelete(false);
            accountGone();
          }}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </section>
  );
}
