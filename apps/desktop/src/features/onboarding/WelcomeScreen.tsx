import { useState, type FormEvent, type ReactNode } from "react";

import { Icon } from "../../components/Icon";
import { PasswordField } from "../../components/PasswordField";
import { api, toMessage } from "../../lib/ipc";
import { AuthLayout, RecoveryKeyLink, SoonButton } from "../lock/AuthLayout";

type Props = {
  onUnlocked: () => void;
};

type Mode = "signin" | "create";
type CreateStep = "email" | "otp" | "password";
type SigninStep = "email" | "password";

type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Good" | "Strong";
};

function evaluatePasswordStrength(pwd: string): PasswordStrength {
  if (pwd.length < 8) return { score: 0, label: "Too short" };
  let score = 1;
  const variety = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((pattern) => pattern.test(pwd)).length;
  if (variety >= 2 && pwd.length >= 10) score++;
  if (variety >= 3 && pwd.length >= 12) score++;
  if (pwd.length >= 16 || (variety >= 3 && pwd.length >= 14)) score++;
  const labels = ["Too short", "Weak", "Fair", "Good", "Strong"] as const;
  return { score: score as PasswordStrength["score"], label: labels[score] };
}

const CREATE_STEPS: { key: CreateStep; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "otp", label: "Code" },
  { key: "password", label: "Master password" },
];

function StepProgress({ current }: { current: CreateStep }) {
  const index = CREATE_STEPS.findIndex((step) => step.key === current);
  return (
    <div className="steps">
      <ol className="steps-bars" aria-label="Account setup">
        {CREATE_STEPS.map((step, position) => (
          <li
            key={step.key}
            className={position <= index ? "is-on" : undefined}
            aria-current={position === index ? "step" : undefined}
          >
            <span className="visually-hidden">
              {position < index ? `${step.label}, done` : step.label}
            </span>
          </li>
        ))}
      </ol>
      <span className="steps-label" aria-hidden="true">
        Step {index + 1} of {CREATE_STEPS.length}
      </span>
    </div>
  );
}

/** Rough entropy from length and the character sets used. */
function estimateBits(pwd: string): number {
  const pool =
    (/[a-z]/.test(pwd) ? 26 : 0) +
    (/[A-Z]/.test(pwd) ? 26 : 0) +
    (/[0-9]/.test(pwd) ? 10 : 0) +
    (/[^a-zA-Z0-9]/.test(pwd) ? 33 : 0);
  return pool === 0 ? 0 : Math.round(pwd.length * Math.log2(pool));
}

function Complexity({ password, confirm }: { password: string; confirm: string }) {
  const strength = evaluatePasswordStrength(password);
  const checks = [
    { label: "12+ characters", met: password.length >= 12 },
    { label: "Upper & lowercase", met: /[a-z]/.test(password) && /[A-Z]/.test(password) },
    { label: "Number & symbol", met: /[0-9]/.test(password) && /[^a-zA-Z0-9]/.test(password) },
    { label: "Passwords match", met: password.length > 0 && password === confirm },
  ];
  return (
    <div className={`complexity strength is-${strength.score}`}>
      <div className="complexity-head">
        <span className="complexity-title">Complexity</span>
        <span className="complexity-score mono">
          {password.length > 0 ? `${estimateBits(password)} bits • ${strength.label}` : "Not set"}
        </span>
      </div>
      <span className="strength-segments" aria-hidden="true">
        {[1, 2, 3, 4].map((segment) => (
          <span key={segment} className={segment <= strength.score ? "is-on" : undefined} />
        ))}
      </span>
      <ul className="complexity-checks">
        {checks.map((check) => (
          <li key={check.label} className={check.met ? "is-met" : undefined}>
            <Icon name={check.met ? "checkCircle" : "circle"} size={16} />
            {check.label}
            <span className="visually-hidden">{check.met ? ", done" : ", not yet"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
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

  const feedback = (
    <>
      {message && (
        <p className="auth-status" role="status">
          <Icon name="checkCircle" />
          {message}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </>
  );

  const emailField = (
    <div className="field">
      <label htmlFor="welcome-email">{creating ? "Work or personal email" : "Account email"}</label>
      <div className="input-group">
        <Icon name="mail" />
        <input
          id="welcome-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
    </div>
  );

  let title: string;
  let sub: ReactNode;
  if (creating) {
    if (createStep === "email") {
      title = "Enter your email";
      sub = "We’ll send a 6-digit code to confirm it’s yours.";
    } else if (createStep === "otp") {
      title = "Check your email";
      sub = (
        <>
          We sent a 6-digit code to <strong>{email.trim()}</strong>.
        </>
      );
    } else {
      title = "Set master password";
      sub = "It derives your encryption key on this device and never leaves it.";
    }
  } else if (signinStep === "email") {
    title = "Sign in";
    sub = "Passwords, SSH keys, hosts and notes, decrypted only on your device.";
  } else {
    title = "Welcome back";
    sub = (
      <>
        Enter the master password for <strong>{email.trim()}</strong>.
      </>
    );
  }

  return (
    <AuthLayout title={title} sub={sub} above={creating ? <StepProgress current={createStep} /> : undefined}>
      <div className="segmented auth-mode" role="group" aria-label="Sign in or create an account">
        <button
          type="button"
          className="segmented-option"
          aria-pressed={!creating}
          onClick={() => switchMode("signin")}
        >
          Sign in
        </button>
        <button
          type="button"
          className="segmented-option"
          aria-pressed={creating}
          onClick={() => switchMode("create")}
        >
          Create account
        </button>
      </div>

      {creating && createStep === "email" && (
        <form className="auth-form" onSubmit={handleCreateEmailSubmit}>
          {emailField}
          {feedback}
          <button
            className="btn btn-primary btn-large auth-wide"
            type="submit"
            disabled={email.trim().length === 0 || busy !== null}
          >
            <Icon name="mail" />
            {busy === "code" ? "Sending code…" : "Continue"}
          </button>
        </form>
      )}

      {creating && createStep === "otp" && (
        <form
          className="auth-form"
          onSubmit={(e) => {
            e.preventDefault();
            void handleVerifyOtp(code);
          }}
        >
          <div className="field">
            <label htmlFor="welcome-code">Verification code</label>
            <div className="otp">
              <input
                id="welcome-code"
                className="otp-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                value={code}
                onChange={(e) => handleCodeChange(e.target.value)}
              />
              <span className="otp-cells" aria-hidden="true">
                {Array.from({ length: 6 }, (_, index) => (
                  <span
                    key={index}
                    className={`otp-cell${index === Math.min(code.length, 5) ? " is-active" : ""}${
                      index < code.length ? " is-filled" : ""
                    }`}
                  >
                    {code[index] ?? ""}
                  </span>
                ))}
              </span>
            </div>
          </div>
          <div className="auth-links">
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
            <button type="button" className="btn-link" onClick={handleResendCode} disabled={busy !== null}>
              Resend code
            </button>
          </div>
          {feedback}
          <button
            className="btn btn-primary btn-large auth-wide"
            type="submit"
            disabled={code.trim().length !== 6 || busy !== null}
          >
            <Icon name="check" />
            {busy === "verify" ? "Verifying…" : "Verify code"}
          </button>
        </form>
      )}

      {creating && createStep === "password" && (
        <form className="auth-form" onSubmit={handleFinishSignup}>
          <p className="verified">
            <Icon name="checkCircle" size={16} />
            Email verified: {email.trim()}
          </p>

          <PasswordField
            id="welcome-password"
            label="Master password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            placeholder="Create a strong master password"
            autoFocus
          />
          <PasswordField
            id="welcome-confirm"
            label="Confirm master password"
            icon="lock"
            value={confirm}
            onChange={setConfirm}
            autoComplete="new-password"
            placeholder="Re-enter master password"
          />

          <Complexity password={password} confirm={confirm} />

          <div className="field">
            <label htmlFor="welcome-hint">Password hint (optional)</label>
            <input
              id="welcome-hint"
              className="input"
              placeholder="A memory trigger, not your password"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
            />
          </div>

          <div className="notice">
            <Icon name="shieldCheck" />
            <p>
              <strong>Zero-knowledge security.</strong> Your master password is never sent to the server, so if you
              lose it, nobody can recover your data.
            </p>
          </div>

          {tooShort && <p className="hint">Use at least 8 characters.</p>}
          {mismatch && <p className="hint">Those passwords don't match yet.</p>}
          {feedback}

          <button
            className="btn btn-primary btn-large auth-wide"
            type="submit"
            disabled={password.length < 8 || password !== confirm || busy !== null}
          >
            <Icon name="addModerator" />
            {busy === "connect" ? "Creating vault…" : "Create encrypted vault"}
          </button>
        </form>
      )}

      {!creating && signinStep === "email" && (
        <form className="auth-form" onSubmit={handleSigninEmailSubmit}>
          {emailField}

          {unknownAccount && (
            <div className="notice notice-warn">
              <Icon name="alert" />
              <div className="notice-body">
                <p>
                  No account found for <strong>{email.trim()}</strong>.
                </p>
                <button type="button" className="btn btn-small" onClick={() => switchMode("create")}>
                  Create an account with this email
                </button>
              </div>
            </div>
          )}

          {feedback}
          <button
            className="btn btn-primary btn-large auth-wide"
            type="submit"
            disabled={email.trim().length === 0 || busy !== null}
          >
            <Icon name="forward" />
            {busy === "prelogin" ? "Checking…" : "Continue"}
          </button>
        </form>
      )}

      {!creating && signinStep === "password" && (
        <>
          <form className="auth-form" onSubmit={handleSigninPasswordSubmit}>
            <PasswordField
              id="welcome-password"
              label="Master password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              placeholder="Enter master password"
              autoFocus
              large
              labelAction={<RecoveryKeyLink />}
            />

            <div className="auth-links">
              <button type="button" className="btn-link" onClick={handleSendHint} disabled={busy !== null}>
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

            {feedback}
            <button
              className="btn btn-primary btn-large auth-wide"
              type="submit"
              disabled={password.length === 0 || busy !== null}
            >
              <Icon name="unlock" />
              {busy === "connect" ? "Unlocking…" : "Unlock vault"}
            </button>
          </form>
          <SoonButton icon="fingerprint">Unlock with passkey</SoonButton>
        </>
      )}
    </AuthLayout>
  );
}
