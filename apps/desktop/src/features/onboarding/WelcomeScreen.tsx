import { useState } from "react";

import { Segmented } from "../../components/Segmented";
import { StepProgress } from "../../components/StepProgress";
import { api, toMessage } from "../../lib/ipc";
import { AuthLayout } from "../lock/AuthLayout";
import { explainCreate } from "../recovery/explain";
import { RecoveryFlow } from "../recovery/RecoveryFlow";
import { RecoveryKitStep } from "../recovery/RecoveryKitStep";
import { AuthFeedback } from "./AuthFeedback";
import { CreateEmailStep } from "./steps/CreateEmailStep";
import { CreatePasswordStep } from "./steps/CreatePasswordStep";
import { welcomeHeading } from "./steps/heading";
import { OtpStep } from "./steps/OtpStep";
import { SigninEmailStep } from "./steps/SigninEmailStep";
import { SigninPasswordStep } from "./steps/SigninPasswordStep";
import type { Busy, CreateStep, SigninStep } from "./steps/types";

type Props = {
  onUnlocked: () => void;
  /** The vault locked before setup was finished; the person has to unlock it to go on. */
  onLocked?: () => void;
};

type Mode = "signin" | "create";

const CREATE_STEPS: { key: CreateStep; label: string }[] = [
  { key: "email", label: "Email" },
  { key: "otp", label: "Code" },
  { key: "password", label: "Master password" },
  { key: "kit", label: "Recovery kit" },
];

const LAST_EMAIL_KEY = "myvault:last_email";

function rememberedEmail(): string {
  try {
    return localStorage.getItem(LAST_EMAIL_KEY) || "";
  } catch {
    return "";
  }
}

function rememberEmail(email: string) {
  try {
    localStorage.setItem(LAST_EMAIL_KEY, email);
  } catch {
    // Remembering the email is a convenience; carry on without it.
  }
}

/**
 * Create an account or sign in, one step at a time. This holds what spans steps (where we are, the
 * verified email and code, the pending recovery key); what a step alone needs, such as the password
 * being typed, lives in that step.
 */
export function WelcomeScreen({ onUnlocked, onLocked }: Props) {
  const [mode, setMode] = useState<Mode>("signin");
  const [createStep, setCreateStep] = useState<CreateStep>("email");
  const [signinStep, setSigninStep] = useState<SigninStep>("email");

  const [email, setEmail] = useState(rememberedEmail);
  // The code that was verified, sent again with the account so the server knows it was this email.
  const [code, setCode] = useState("");
  // When the latest code was asked for, so the code step can count down to its expiry.
  const [codeSentAt, setCodeSentAt] = useState(0);
  // The account is made at the password step, so a retry there must not register it twice.
  const [accountCreated, setAccountCreated] = useState(false);
  // Shown once on the last step. Dropped as soon as that step is done with.
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);

  const [unknownAccount, setUnknownAccount] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const creating = mode === "create";

  function clearFeedback() {
    setError(null);
    setMessage(null);
  }

  function switchMode(next: Mode) {
    setMode(next);
    setCreateStep("email");
    setSigninStep("email");
    clearFeedback();
    setUnknownAccount(false);
    setCode("");
    if (next === "signin") {
      const remembered = rememberedEmail();
      if (remembered) setEmail(remembered);
    }
  }

  // --- Create account, step 1: request a code ---
  async function handleCreateEmailSubmit() {
    const cleanEmail = email.trim();
    if (!cleanEmail || busy !== null) return;
    setBusy("code");
    clearFeedback();
    // Taken before the request, so the countdown never promises more time than the code has.
    const requestedAt = Date.now();
    try {
      await api.accountRequestVerification(cleanEmail);
      setCodeSentAt(requestedAt);
      setCreateStep("otp");
      setMessage(`Verification code sent to ${cleanEmail}.`);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  // --- Create account, step 2: verify the code ---
  async function handleVerifyOtp(codeToVerify: string) {
    const cleanCode = codeToVerify.trim();
    if (cleanCode.length !== 6 || busy !== null) return;
    setBusy("verify");
    clearFeedback();
    try {
      await api.accountVerifyOtp(email.trim(), cleanCode);
      setCode(cleanCode);
      setCreateStep("password");
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleResendCode() {
    if (busy !== null) return;
    setBusy("code");
    clearFeedback();
    const requestedAt = Date.now();
    try {
      await api.accountRequestVerification(email.trim());
      setCodeSentAt(requestedAt);
      setMessage(`A fresh verification code was sent to ${email.trim()}.`);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  // --- Create account, step 3: make the account and its vault ---
  async function handleFinishSignup(password: string, hint: string) {
    if (busy !== null) return;
    setBusy("connect");
    clearFeedback();
    try {
      if (!accountCreated) {
        await api.accountConnect(email.trim(), password, code.trim(), hint.trim() || undefined);
        setAccountCreated(true);
        rememberEmail(email.trim());
      }
      // The account and vault exist now. Setup is not finished until the person has saved a
      // recovery kit, so the vault does not open yet.
      setRecoveryKey(await api.recoveryKeyCreate(password));
      setCreateStep("kit");
    } catch (err) {
      setError(accountCreated ? explainCreate(err) : toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function finishSetup() {
    setRecoveryKey(null);
    onUnlocked();
  }

  function abandonSetup(reason: "locked" | "expired") {
    setRecoveryKey(null);
    if (reason === "locked" && onLocked) onLocked();
    else onUnlocked();
  }

  // --- Sign in, step 1: does the account exist? ---
  async function handleSigninEmailSubmit() {
    const cleanEmail = email.trim();
    if (!cleanEmail || busy !== null) return;
    setBusy("prelogin");
    clearFeedback();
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

  // --- Sign in, step 2: unlock the vault ---
  async function handleSigninPasswordSubmit(password: string) {
    if (busy !== null) return;
    setBusy("connect");
    clearFeedback();
    try {
      await api.accountConnect(email.trim(), password);
      rememberEmail(email.trim());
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
    clearFeedback();
    try {
      await api.accountRequestHint(email.trim());
      setMessage(`If an account hint exists, it was sent to ${email.trim()}.`);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (recovering) {
    return (
      <RecoveryFlow
        initialEmail={email.trim()}
        onUnlocked={onUnlocked}
        // The vault now exists here and opens with the new password.
        onLocked={onLocked ?? (() => setRecovering(false))}
        onCancel={() => setRecovering(false)}
      />
    );
  }

  const feedback = <AuthFeedback message={message} error={error} />;
  const { title, sub } = welcomeHeading(
    creating ? { creating: true, step: createStep } : { creating: false, step: signinStep },
    email,
  );

  return (
    <AuthLayout
      title={title}
      sub={sub}
      above={
        creating ? <StepProgress steps={CREATE_STEPS} current={createStep} label="Account setup" /> : undefined
      }
    >
      {!(creating && createStep === "kit") && (
        <Segmented
          className="auth-mode"
          label="Sign in or create an account"
          value={creating ? "create" : "signin"}
          onChange={switchMode}
          options={[
            { value: "signin", label: "Sign in" },
            { value: "create", label: "Create account" },
          ]}
        />
      )}

      {creating && createStep === "email" && (
        <CreateEmailStep
          email={email}
          onEmailChange={setEmail}
          busy={busy}
          feedback={feedback}
          onSubmit={() => void handleCreateEmailSubmit()}
        />
      )}

      {creating && createStep === "otp" && (
        <OtpStep
          sentAt={codeSentAt}
          busy={busy}
          feedback={feedback}
          onVerify={(value) => void handleVerifyOtp(value)}
          onChangeEmail={() => {
            setCreateStep("email");
            clearFeedback();
          }}
          onResend={() => void handleResendCode()}
        />
      )}

      {creating && createStep === "password" && (
        <CreatePasswordStep
          email={email}
          busy={busy}
          feedback={feedback}
          onSubmit={(password, hint) => void handleFinishSignup(password, hint)}
        />
      )}

      {creating && createStep === "kit" && recoveryKey && (
        <RecoveryKitStep
          recoveryKey={recoveryKey}
          continueLabel="Open my vault"
          onDone={finishSetup}
          onLost={abandonSetup}
        />
      )}

      {!creating && signinStep === "email" && (
        <SigninEmailStep
          email={email}
          onEmailChange={setEmail}
          busy={busy}
          feedback={feedback}
          unknownAccount={unknownAccount}
          onCreateAccount={() => switchMode("create")}
          onSubmit={() => void handleSigninEmailSubmit()}
        />
      )}

      {!creating && signinStep === "password" && (
        <SigninPasswordStep
          busy={busy}
          feedback={feedback}
          onSubmit={(password) => void handleSigninPasswordSubmit(password)}
          onSendHint={() => void handleSendHint()}
          onSwitchAccount={() => {
            setSigninStep("email");
            clearFeedback();
          }}
          onForgotPassword={() => setRecovering(true)}
        />
      )}
    </AuthLayout>
  );
}
