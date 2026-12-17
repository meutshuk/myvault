import { useState, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { Complexity } from "../../components/PasswordComplexity";
import { PasswordField } from "../../components/PasswordField";
import { StepProgress, type Step } from "../../components/StepProgress";
import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { api } from "../../lib/ipc";
import { AuthLayout } from "../lock/AuthLayout";
import { explainRecoveryCheck, explainRecoveryComplete } from "./explain";
import { RecoveryKitStep } from "./RecoveryKitStep";
import "./recovery.css";

type FlowStep = "warning" | "key" | "password" | "kit";

const PROGRESS: Step<Exclude<FlowStep, "warning">>[] = [
  { key: "key", label: "Recovery key" },
  { key: "password", label: "New password" },
  { key: "kit", label: "New recovery kit" },
];

const TITLES: Record<FlowStep, { title: string; sub: string }> = {
  warning: {
    title: "Reset your master password",
    sub: "Only if you’ve forgotten it and you have your recovery kit.",
  },
  key: {
    title: "Enter your recovery key",
    sub: "It’s on your recovery kit, and starts with MV1.",
  },
  password: {
    title: "Choose a new master password",
    sub: "Your items stay as they are. Only the password that opens them changes.",
  },
  kit: {
    title: "Save your new recovery kit",
    sub: "The one you just used no longer works.",
  },
};

type Props = {
  /** Filled in for the person where the account is already known. */
  initialEmail?: string;
  /** The vault is open and the new recovery kit has been saved. */
  onUnlocked: () => void;
  /** The vault locked before the new kit was saved; it opens with the new password. */
  onLocked: () => void;
  /** The person backed out. Nothing has changed. */
  onCancel: () => void;
};

/**
 * Resetting a forgotten master password with the recovery key: the last resort.
 *
 * The key is typed once and handed to Rust, which holds it for the rest of the flow, so only
 * the new password has to be sent after it. Nothing changes until the new password is set. The
 * flow then ends on the new recovery kit, which cannot be skipped.
 */
export function RecoveryFlow({ initialEmail = "", onUnlocked, onLocked, onCancel }: Props) {
  const [step, setStep] = useState<FlowStep>("warning");
  const [email, setEmail] = useState(initialEmail);
  const [keyText, setKeyText] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // Shown once on the last step. Dropped as soon as that step is done with.
  const [newKey, setNewKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "complete" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tooShort = password.length > 0 && password.length < 8;
  const mismatch = confirm.length > 0 && confirm !== password;
  const { title, sub } = TITLES[step];

  async function cancel() {
    try {
      await api.recoveryCancel();
    } catch {
      // Nothing is held that matters: it forgets itself after a few minutes.
    }
    onCancel();
  }

  async function check(event: FormEvent) {
    event.preventDefault();
    if (busy || !email.trim() || !keyText.trim()) return;
    setBusy("check");
    setError(null);
    try {
      await api.recoveryCheck(email.trim(), keyText);
      // From here on Rust holds the key.
      setKeyText("");
      setStep("password");
    } catch (err) {
      setError(explainRecoveryCheck(err));
    } finally {
      setBusy(null);
    }
  }

  async function complete(event: FormEvent) {
    event.preventDefault();
    if (busy || password.length < 8 || password !== confirm) return;
    setBusy("complete");
    setError(null);
    try {
      const next = await api.recoveryComplete(password);
      setPassword("");
      setConfirm("");
      setNewKey(next);
      setStep("kit");
    } catch (err) {
      const problem = explainRecoveryComplete(err);
      if (problem.restart) {
        // The key was forgotten or spent, so it has to be entered again.
        setPassword("");
        setConfirm("");
        setStep("key");
      }
      setError(problem.message);
    } finally {
      setBusy(null);
    }
  }

  function finish() {
    setNewKey(null);
    onUnlocked();
  }

  function lost(reason: "locked" | "expired") {
    setNewKey(null);
    // Locked: it opens with the new password. Expired: the vault is open.
    if (reason === "locked") onLocked();
    else onUnlocked();
  }

  return (
    <AuthLayout
      title={title}
      sub={sub}
      above={
        step === "warning" ? undefined : (
          <StepProgress steps={PROGRESS} current={step} label="Password reset" />
        )
      }
    >
      {step === "warning" && (
        <div className="auth-form">
          <div className="notice notice-warn">
            <Icon name="alert" />
            <div className="notice-body">
              <p>
                <strong>This is a last resort.</strong> Resetting your master password:
              </p>
              <ul className="recovery-consequences">
                <li>signs out all your other devices,</li>
                <li>replaces your recovery kit with a new one, which you’ll save next.</li>
              </ul>
              <p>
                You need your recovery kit. Without it, a forgotten master password can’t be
                recovered, and MyVault can’t help.
              </p>
            </div>
          </div>
          <Button
            variant="primary"
            size="large"
            className="auth-wide"
            onClick={() => setStep("key")}
          >
            <Icon name="forward" />
            I have my recovery kit
          </Button>
          <div className="auth-links">
            <Button variant="link" onClick={() => void cancel()}>
              Back to sign in
            </Button>
          </div>
        </div>
      )}

      {step === "key" && (
        <form className="auth-form" onSubmit={check}>
          <div className="field">
            <label htmlFor="recovery-email">Account email</label>
            <input
              id="recovery-email"
              className="input"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoFocus={!initialEmail}
            />
          </div>
          <div className="field">
            <label htmlFor="recovery-key">Recovery key</label>
            {/* Two lines, so the whole key can be seen when it is pasted or typed. */}
            <textarea
              id="recovery-key"
              className="input recovery-key-input"
              rows={2}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder="MV1-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
              value={keyText}
              onChange={(event) => setKeyText(event.target.value)}
              onKeyDown={(event) => {
                // Enter submits, as it does in a one-line field. Line breaks mean nothing in a key.
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              autoFocus={Boolean(initialEmail)}
            />
          </div>
          {error && (
            <ErrorText>
              {error}
            </ErrorText>
          )}
          <Button
            variant="primary"
            size="large"
            className="auth-wide"
            type="submit"
            disabled={!email.trim() || !keyText.trim() || busy !== null}
          >
            <Icon name="check" />
            {busy === "check" ? "Checking…" : "Check recovery key"}
          </Button>
          <div className="auth-links">
            <Button variant="link" onClick={() => void cancel()}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {step === "password" && (
        <form className="auth-form" onSubmit={complete}>
          <p className="verified">
            <Icon name="checkCircle" size={16} />
            Recovery key accepted for {email.trim()}
          </p>
          <PasswordField
            id="recovery-new-password"
            label="New master password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            placeholder="Choose a new master password"
            autoFocus
          />
          <PasswordField
            id="recovery-new-confirm"
            label="Confirm new master password"
            icon="lock"
            value={confirm}
            onChange={setConfirm}
            autoComplete="new-password"
            placeholder="Re-enter the new master password"
          />
          <Complexity password={password} confirm={confirm} />
          <div className="notice">
            <Icon name="shieldCheck" />
            <p>Your other devices will be signed out, and you’ll get a new recovery kit.</p>
          </div>
          {tooShort && <p className="hint">Use at least 8 characters.</p>}
          {mismatch && <p className="hint">Those passwords don’t match yet.</p>}
          {error && (
            <ErrorText>
              {error}
            </ErrorText>
          )}
          <Button
            variant="primary"
            size="large"
            className="auth-wide"
            type="submit"
            disabled={password.length < 8 || password !== confirm || busy !== null}
          >
            <Icon name="unlock" />
            {busy === "complete" ? "Resetting…" : "Reset master password"}
          </Button>
          <div className="auth-links">
            <Button variant="link" onClick={() => void cancel()}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {step === "kit" && newKey && (
        <RecoveryKitStep
          recoveryKey={newKey}
          continueLabel="Open my vault"
          previousKitStillWorks={false}
          onDone={finish}
          onLost={lost}
        />
      )}
    </AuthLayout>
  );
}
