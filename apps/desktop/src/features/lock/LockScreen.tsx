import { useState, type FormEvent } from "react";
import { api, toMessage } from "../../lib/ipc";

type Props = {
  vaultExists: boolean;
  onUnlocked: () => void;
};

export function LockScreen({ vaultExists, onUnlocked }: Props) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const creating = !vaultExists;
  const tooShort = creating && password.length > 0 && password.length < 8;
  const mismatch = creating && confirm.length > 0 && confirm !== password;
  const canSubmit =
    (creating ? password.length >= 8 && password === confirm : password.length > 0) && !busy;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        await api.vaultCreate(password);
      } else {
        await api.vaultUnlock(password);
      }
      setPassword("");
      setConfirm("");
      onUnlocked();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lock-screen">
      <div className="lock-panel">
        <h1 className="wordmark">MyVault</h1>
        <p className="lock-subtitle">
          {creating
            ? "Choose a master password. It never leaves this device, and it cannot be recovered if you forget it."
            : "Enter your master password to unlock this vault."}
        </p>
        <form className="lock-form" onSubmit={submit}>
          <label htmlFor="master-password">Master password</label>
          <input
            id="master-password"
            className="input"
            type="password"
            autoFocus
            autoComplete={creating ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {creating && (
            <>
              <label htmlFor="confirm-password">Confirm master password</label>
              <input
                id="confirm-password"
                className="input"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
            </>
          )}
          {tooShort && <p className="hint">Use at least 8 characters.</p>}
          {mismatch && <p className="hint">Those passwords don't match yet.</p>}
          {error && <p className="error-text">{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={!canSubmit}>
            {creating ? "Create vault" : "Unlock"}
          </button>
        </form>
      </div>
    </div>
  );
}
