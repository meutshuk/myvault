import { useState, type FormEvent } from "react";
import { api, toMessage } from "../../lib/ipc";

type Props = {
  onUnlocked: () => void;
};

type Mode = "signin" | "create";
type CreateStep = "email" | "otp" | "password";
type SigninStep = "email" | "password";

type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Good" | "Strong";
  percent: number;
  color: string;
};

function evaluatePasswordStrength(pwd: string): PasswordStrength {
  if (pwd.length === 0) {
    return { score: 0, label: "Too short", percent: 0, color: "transparent" };
  }
  if (pwd.length < 8) {
    return { score: 0, label: "Too short", percent: 20, color: "var(--danger)" };
  }
  let score = 1;
  const hasLower = /[a-z]/.test(pwd);
  const hasUpper = /[A-Z]/.test(pwd);
  const hasDigit = /[0-9]/.test(pwd);
  const hasSymbol = /[^a-zA-Z0-9]/.test(pwd);
  const variety = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;

  if (variety >= 2 && pwd.length >= 10) score++;
  if (variety >= 3 && pwd.length >= 12) score++;
  if (pwd.length >= 16 || (variety >= 3 && pwd.length >= 14)) score++;

  switch (score) {
    case 1:
      return { score: 1, label: "Weak", percent: 35, color: "var(--danger)" };
    case 2:
      return { score: 2, label: "Fair", percent: 60, color: "var(--warn)" };
    case 3:
      return { score: 3, label: "Good", percent: 80, color: "var(--accent)" };
    case 4:
    default:
      return { score: 4, label: "Strong", percent: 100, color: "var(--accent-strong)" };
  }
}

export function WelcomeScreen({ onUnlocked }: Props) {
  const [mode, setMode] = useState<Mode>("signin");
  const [createStep, setCreateStep] = useState<CreateStep>("email");
  const [signinStep, setSigninStep] = useState<SigninStep>("email");

  const [email, setEmail] = useState(() => {
    try {
      return localStorage.getItem("myvault:last_email") || "";
    } catch {
      return "";
    }
  });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [hint, setHint] = useState("");
  const [code, setCode] = useState("");

  const [unknownAccount, setUnknownAccount] = useState(false);
  const [busy, setBusy] = useState<"code" | "verify" | "connect" | "hint" | "prelogin" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const creating = mode === "create";
  const tooShort = creating && password.length > 0 && password.length < 8;
  const mismatch = creating && confirm.length > 0 && confirm !== password;
  const strength = evaluatePasswordStrength(password);

  function switchMode(next: Mode) {
    setMode(next);
    setCreateStep("email");
    setSigninStep("email");
    setError(null);
    setMessage(null);
    setUnknownAccount(false);
    setPassword("");
    setConfirm("");
    setCode("");
    if (next === "signin") {
      try {
        const remembered = localStorage.getItem("myvault:last_email");
        if (remembered) setEmail(remembered);
      } catch {
        // ignore
      }
    }
  }

  // --- Sign Up Step 1: Request OTP ---
  async function handleCreateEmailSubmit(e: FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || busy !== null) return;
    setBusy("code");
    setError(null);
    setMessage(null);
    try {
      await api.accountRequestVerification(cleanEmail);
      setCreateStep("otp");
      setMessage(`Verification code sent to ${cleanEmail}.`);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  // --- Sign Up Step 2: Verify OTP ---
  async function handleVerifyOtp(codeToVerify: string) {
    const cleanCode = codeToVerify.trim();
    if (cleanCode.length !== 6 || busy !== null) return;
    setBusy("verify");
    setError(null);
    setMessage(null);
    try {
      await api.accountVerifyOtp(email.trim(), cleanCode);
      setCreateStep("password");
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function handleCodeChange(val: string) {
    const clean = val.replace(/\D/g, "").slice(0, 6);
    setCode(clean);
    if (clean.length === 6) {
      void handleVerifyOtp(clean);
    }
  }

  async function handleResendCode() {
    if (busy !== null) return;
    setBusy("code");
    setError(null);
    setMessage(null);
    try {
      await api.accountRequestVerification(email.trim());
      setMessage(`A fresh verification code was sent to ${email.trim()}.`);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  // --- Sign Up Step 3: Finish Setup & Unlock ---
  async function handleFinishSignup(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8 || password !== confirm || busy !== null) return;
    setBusy("connect");
    setError(null);
    setMessage(null);
    try {
      await api.accountConnect(
        email.trim(),
        password,
        code.trim(),
        hint.trim() || undefined,
      );
      try {
        localStorage.setItem("myvault:last_email", email.trim());
      } catch {
        // ignore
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

  // --- Sign In Step 1: Prelogin Check ---
  async function handleSigninEmailSubmit(e: FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || busy !== null) return;
    setBusy("prelogin");
    setError(null);
    setMessage(null);
    setUnknownAccount(false);
    try {
      const res = await api.accountPrelogin(cleanEmail);
      if (res.exists) {
        setSigninStep("password");
      } else {
        setUnknownAccount(true);
      }
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  // --- Sign In Step 2: Unlock Vault ---
  async function handleSigninPasswordSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy !== null) return;
    setBusy("connect");
    setError(null);
    setMessage(null);
    try {
      await api.accountConnect(email.trim(), password);
      try {
        localStorage.setItem("myvault:last_email", email.trim());
      } catch {
        // ignore
      }
      setPassword("");
      onUnlocked();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleSendHint() {
    if (busy !== null) return;
    setBusy("hint");
    setError(null);
    setMessage(null);
    try {
      await api.accountRequestHint(email.trim());
      setMessage(`If an account hint exists, it was sent to ${email.trim()}.`);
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
            ? "Create a zero-knowledge encrypted vault. Your master password never leaves this device."
            : "Sign in with your email and master password to access your encrypted vault."}
        </p>

        {/* Top Mode Switcher */}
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

        {/* ==================== CREATE ACCOUNT WIZARD ==================== */}
        {creating && (
          <>
            {createStep === "email" && (
              <form className="lock-form" onSubmit={handleCreateEmailSubmit}>
                <div className="form-header">
                  <h2>Enter your email</h2>
                  <p className="hint">We'll send a 6-digit verification code to get started.</p>
                </div>

                <label htmlFor="welcome-email">Email</label>
                <input
                  id="welcome-email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />

                {message && <p className="copy-note">{message}</p>}
                {error && <p className="error-text">{error}</p>}

                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={email.trim().length === 0 || busy !== null}
                >
                  {busy === "code" ? "Sending code…" : "Continue"}
                </button>
              </form>
            )}

            {createStep === "otp" && (
              <form
                className="lock-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleVerifyOtp(code);
                }}
              >
                <div className="form-header">
                  <h2>Check your email</h2>
                  <p className="hint">
                    We sent a 6-digit verification code to <strong>{email.trim()}</strong>.
                  </p>
                </div>

                <label htmlFor="welcome-code">Verification code</label>
                <input
                  id="welcome-code"
                  className="input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  maxLength={6}
                  autoFocus
                  value={code}
                  onChange={(e) => handleCodeChange(e.target.value)}
                />

                <div className="form-links">
                  <button
                    type="button"
                    className="btn-link"
                    onClick={handleResendCode}
                    disabled={busy !== null}
                  >
                    Resend code
                  </button>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setCreateStep("email");
                      setError(null);
                      setMessage(null);
                    }}
                  >
                    Change email
                  </button>
                </div>

                {message && <p className="copy-note">{message}</p>}
                {error && <p className="error-text">{error}</p>}

                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={code.trim().length !== 6 || busy !== null}
                >
                  {busy === "verify" ? "Verifying…" : "Verify code"}
                </button>
              </form>
            )}

            {createStep === "password" && (
              <form className="lock-form" onSubmit={handleFinishSignup}>
                <div className="form-header">
                  <h2>Set master password</h2>
                </div>

                <div className="verified-pill">✓ Email verified: {email.trim()}</div>

                <div className="callout-zk">
                  <strong>Zero-Knowledge Security:</strong> Your master password encrypts your
                  entire vault. We never store or transmit your master password, so if you lose it,
                  your data cannot be recovered.
                </div>

                <label htmlFor="welcome-password">Master password</label>
                <input
                  id="welcome-password"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />

                {/* Password Strength Meter */}
                {password.length > 0 && (
                  <div className="strength-meter">
                    <div className="strength-track">
                      <div
                        className="strength-bar"
                        style={{
                          width: `${strength.percent}%`,
                          backgroundColor: strength.color,
                        }}
                      />
                    </div>
                    <div className="strength-label">
                      <span>Strength</span>
                      <span style={{ color: strength.color }}>{strength.label}</span>
                    </div>
                  </div>
                )}

                <label htmlFor="welcome-confirm">Confirm master password</label>
                <input
                  id="welcome-confirm"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />

                <label htmlFor="welcome-hint">Password hint (optional)</label>
                <input
                  id="welcome-hint"
                  className="input"
                  placeholder="A memory trigger, not your password"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                />

                {tooShort && <p className="hint">Use at least 8 characters.</p>}
                {mismatch && <p className="hint">Those passwords don't match yet.</p>}
                {message && <p className="copy-note">{message}</p>}
                {error && <p className="error-text">{error}</p>}

                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={password.length < 8 || password !== confirm || busy !== null}
                >
                  {busy === "connect" ? "Creating vault…" : "Create encrypted vault"}
                </button>
              </form>
            )}
          </>
        )}

        {/* ==================== SIGN IN WIZARD ==================== */}
        {!creating && (
          <>
            {signinStep === "email" && (
              <form className="lock-form" onSubmit={handleSigninEmailSubmit}>
                <div className="form-header">
                  <h2>Sign in</h2>
                  <p className="hint">Enter the email for your MyVault account.</p>
                </div>

                <label htmlFor="welcome-email">Email</label>
                <input
                  id="welcome-email"
                  className="input"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />

                {unknownAccount && (
                  <div className="callout-zk">
                    No account found for <strong>{email.trim()}</strong>.
                    <div style={{ marginTop: "8px" }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => {
                          switchMode("create");
                        }}
                      >
                        Create account
                      </button>
                    </div>
                  </div>
                )}

                {message && <p className="copy-note">{message}</p>}
                {error && <p className="error-text">{error}</p>}

                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={email.trim().length === 0 || busy !== null}
                >
                  {busy === "prelogin" ? "Checking…" : "Continue"}
                </button>
              </form>
            )}

            {signinStep === "password" && (
              <form className="lock-form" onSubmit={handleSigninPasswordSubmit}>
                <div className="form-header">
                  <h2>Welcome back</h2>
                  <p className="hint">
                    Enter master password for <strong>{email.trim()}</strong>
                  </p>
                </div>

                <label htmlFor="welcome-password">Master password</label>
                <input
                  id="welcome-password"
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />

                <div className="form-links">
                  <button
                    type="button"
                    className="btn-link"
                    onClick={handleSendHint}
                    disabled={busy !== null}
                  >
                    Forgot master password? Send hint
                  </button>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setSigninStep("email");
                      setPassword("");
                      setError(null);
                      setMessage(null);
                    }}
                  >
                    Switch account
                  </button>
                </div>

                {message && <p className="copy-note">{message}</p>}
                {error && <p className="error-text">{error}</p>}

                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={password.length === 0 || busy !== null}
                >
                  {busy === "connect" ? "Unlocking…" : "Unlock vault"}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
