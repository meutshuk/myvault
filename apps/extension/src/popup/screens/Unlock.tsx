import { useEffect, useState, type FormEvent } from "react";

import { Button, Icon, PopupShell, SecretField, TextField } from "../../ui";
import { HostAccess } from "../HostAccess";
import { IpcError, describeError, send, type Settings, type Status } from "../ipc";

type Props = {
  status: Status;
  /** Called after the vault is open, or the account was removed from this browser. */
  onChange: () => void;
};

function autoLockLabel(minutes: number | undefined): string {
  if (minutes === undefined) return "";
  if (minutes === 0) return "Auto-lock: on browser exit";
  return minutes % 60 === 0 ? `Auto-lock: ${minutes / 60}h` : `Auto-lock: ${minutes}m`;
}

/** Sign in (first run) or unlock (an account is already in this browser). */
export function Unlock({ status, onChange }: Props) {
  const returning = status.state === "locked" && status.email !== null;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoLock, setAutoLock] = useState<number | undefined>();

  useEffect(() => {
    let live = true;
    send<Settings>({ type: "get_settings" })
      .then((settings) => live && setAutoLock(settings.autoLockMinutes))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await (returning ? send({ type: "unlock", password }) : send({ type: "sign_in", email: email.trim(), password }));
      setPassword(""); // the master password does not stay in the popup
      onChange();
    } catch (failure) {
      setError(describeError(failure instanceof IpcError ? failure.code : "error"));
      if (failure instanceof IpcError && failure.code === "revoked") onChange();
    } finally {
      setBusy(false);
    }
  }

  async function notYou() {
    await send({ type: "sign_out" }).catch(() => {});
    onChange();
  }

  const canSubmit = password.length > 0 && (returning || email.trim().length > 0) && !busy;

  return (
    <PopupShell
      header={
        <header className="mv-header">
          <div className="mv-brand">
            <span className="mv-brand-mark">
              <Icon name="brand" size={16} />
            </span>
            <span className="mv-brand-name">MyVault</span>
          </div>
          <span className="mv-pill">
            <Icon name="lock" size={13} />
            Locked
          </span>
        </header>
      }
    >
      <HostAccess />
      <form className="mv-stack" onSubmit={submit}>
        <div>
          <h1 className="mv-title">{returning ? "Unlock your vault" : "Sign in to unlock"}</h1>
          <p className="mv-sub">Unlock your vault to autofill credentials on this tab.</p>
        </div>

        <div className="mv-card mv-stack">
          {returning ? (
            <p className="mv-account">
              <Icon name="mail" size={16} />
              <span>{status.email}</span>
            </p>
          ) : (
            <TextField
              label="Email address"
              type="email"
              icon="mail"
              value={email}
              onChange={setEmail}
              placeholder="you@domain.dev"
              autoComplete="username"
              autoFocus
              spellCheck={false}
            />
          )}
          <SecretField
            label="Master password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            autoFocus={returning}
            placeholder="Enter master password"
            labelAction={<span className="mv-tag">Zero-knowledge</span>}
            error={error ?? undefined}
          />
          <Button type="submit" icon="unlock" disabled={!canSubmit}>
            {busy ? "Unlocking…" : returning ? "Unlock vault" : "Sign in"}
          </Button>
          {returning ? (
            <button type="button" className="mv-link" onClick={notYou}>
              Not you? Sign out
            </button>
          ) : (
            <p className="mv-note">No account? Create one in the MyVault desktop app.</p>
          )}
        </div>
      </form>
      <footer className="mv-footer">
        <span className="mono">AES-256-GCM • Argon2id</span>
        <span>{autoLockLabel(autoLock)}</span>
      </footer>
    </PopupShell>
  );
}
