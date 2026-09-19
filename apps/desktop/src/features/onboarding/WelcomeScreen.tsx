import { useState, type FormEvent } from "react";
import { api, toMessage } from "../../lib/ipc";

type Props = {
  onUnlocked: () => void;
};

type Mode = "signin" | "create";

export function WelcomeScreen({ onUnlocked }: Props) {
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [hint, setHint] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState<"connect" | "code" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const creating = mode === "create";
  const tooShort = creating && password.length > 0 && password.length < 8;
  const mismatch = creating && confirm.length > 0 && confirm !== password;
  const canSubmit = creating
    ? email.trim().length > 0 &&
      password.length >= 8 &&
      password === confirm &&
      (!codeSent || code.trim().length > 0) &&
      busy === null
    : email.trim().length > 0 && password.length > 0 && busy === null;

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setMessage(null);
    setCodeSent(false);
    setCode("");
  }

  async function requestCode() {
    if (email.trim().length === 0) return;
    setBusy("code");
    setError(null);
    setMessage(null);
    try {
      await api.accountRequestVerification(email.trim());
      setCodeSent(true);
      setMessage("Verification code sent. Check your email.");
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy("connect");
    setError(null);
    setMessage(null);
    try {
      const result = await api.accountConnect(
        email.trim(),
        password,
        creating && codeSent ? code.trim() : undefined,
        creating ? hint.trim() || undefined : undefined,
      );
      if (result.verification_required) {
        setCodeSent(true);
        setMessage("Check your email for a verification code, then enter it below.");
        return;
      }
      setPassword("");
      setConfirm("");
      onUnlocked();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="lock-screen">
      <div className="lock-panel">
        <h1 className="wordmark">MyVault</h1>
        <p className="lock-subtitle">
          {creating
            ? "Create an account with your email. Your master password encrypts everything and never leaves this device."
            : "Sign in with your email and master password. Your vault is restored on this device."}
        </p>

        <div className="editor-actions">
          <button
            type="button"
            className={`btn ${creating ? "" : "btn-primary"}`}
            aria-pressed={!creating}
            onClick={() => switchMode("signin")}
          >
            Sign in
          </button>
          <button
            type="button"
            className={`btn ${creating ? "btn-primary" : ""}`}
            aria-pressed={creating}
            onClick={() => switchMode("create")}
          >
            Create account
          </button>
        </div>

        <form className="lock-form" onSubmit={submit}>
          <label htmlFor="welcome-email">Email</label>
          <input
            id="welcome-email"
            className="input"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />

          {creating && (
            <>
              <label htmlFor="welcome-code">Verification code</label>
              <input
                id="welcome-code"
                className="input"
                inputMode="numeric"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
              <button
                type="button"
                className="btn"
                onClick={requestCode}
                disabled={email.trim().length === 0 || busy !== null}
              >
                {busy === "code" ? "Sending…" : "Email me a code"}
              </button>
            </>
          )}

          <label htmlFor="welcome-password">Master password</label>
          <input
            id="welcome-password"
            className="input"
            type="password"
            autoComplete={creating ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />

          {creating && (
            <>
              <label htmlFor="welcome-confirm">Confirm master password</label>
              <input
                id="welcome-confirm"
                className="input"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
              <label htmlFor="welcome-hint">Password hint (optional)</label>
              <input
                id="welcome-hint"
                className="input"
                value={hint}
                onChange={(event) => setHint(event.target.value)}
              />
            </>
          )}

          {tooShort && <p className="hint">Use at least 8 characters.</p>}
          {mismatch && <p className="hint">Those passwords don't match yet.</p>}
          {message && <p className="copy-note">{message}</p>}
          {error && <p className="error-text">{error}</p>}

          <button className="btn btn-primary" type="submit" disabled={!canSubmit}>
            {busy === "connect" ? "Connecting…" : "Continue"}
          </button>
        </form>
      </div>
    </div>
  );
}
