import { useState, type FormEvent } from "react";
import { api, toMessage } from "../../lib/ipc";

type Props = {
  onUnlocked: () => void;
};

export function LockScreen({ onUnlocked }: Props) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = password.length > 0 && !busy;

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

  return (
    <div className="lock-screen">
      <div className="lock-panel">
        <h1 className="wordmark">MyVault</h1>
        <p className="lock-subtitle">
          Enter your master password to unlock this vault.
        </p>
        <form className="lock-form" onSubmit={submit}>
          <label htmlFor="master-password">Master password</label>
          <input
            id="master-password"
            className="input"
            type="password"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {error && <p className="error-text">{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={!canSubmit}>
            Unlock
          </button>

          <div className="form-links" style={{ justifyContent: "center", marginTop: "12px" }}>
            <button
              type="button"
              className="btn-link"
              onClick={async () => {
                try {
                  await api.accountLogout();
                } catch (err) {
                  setError(toMessage(err));
                }
              }}
            >
              Log out on this device
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
