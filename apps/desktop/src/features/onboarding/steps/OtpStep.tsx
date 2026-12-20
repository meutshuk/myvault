import { useState, type ReactNode } from "react";

import { Button } from "../../../components/Button";
import { Field } from "../../../components/Field";
import { Icon } from "../../../components/Icon";
import { formatCountdown } from "../../../lib/format";
import { useNow } from "../../../lib/useNow";
import type { Busy } from "./types";

const LENGTH = 6;

/** How long the server accepts a code: ten minutes, its default, as the security model states. */
const CODE_LIFETIME_SECS = 10 * 60;

/**
 * "Code expires in 9:41", counting down once a second. It has its own clock so the form is not
 * redrawn every second, and the clock stops when the step goes away.
 */
function CodeExpiry({ sentAt }: { sentAt: number }) {
  const now = useNow(1000);
  const left = Math.min(CODE_LIFETIME_SECS, Math.max(0, Math.ceil((sentAt + CODE_LIFETIME_SECS * 1000 - now) / 1000)));
  const expired = left === 0;
  return (
    <>
      {/* A timer is not read out as it changes; the status below says it once, when it runs out. */}
      <p className={`otp-expiry${expired ? " is-expired" : ""}`} role="timer">
        {expired ? "This code has expired. Send a new one." : `Code expires in ${formatCountdown(left)}`}
      </p>
      <span role="status" className="visually-hidden">
        {expired ? "The verification code has expired." : ""}
      </span>
    </>
  );
}

type Props = {
  /** When the code on its way was asked for, in ms since the epoch. A resend sends a new time. */
  sentAt: number;
  busy: Busy | null;
  feedback: ReactNode;
  /** Called with the six digits, as soon as they are typed or when the form is sent. */
  onVerify: (code: string) => void;
  onChangeEmail: () => void;
  onResend: () => void;
};

/** Create account, step 2: the six-digit code from the email. Owns what has been typed so far. */
export function OtpStep({ sentAt, busy, feedback, onVerify, onChangeEmail, onResend }: Props) {
  const [code, setCode] = useState("");

  function change(value: string) {
    const clean = value.replace(/\D/g, "").slice(0, LENGTH);
    setCode(clean);
    if (clean.length === LENGTH) onVerify(clean);
  }

  return (
    <form
      className="auth-form"
      onSubmit={(e) => {
        e.preventDefault();
        onVerify(code);
      }}
    >
      <Field label="Verification code" htmlFor="welcome-code">
        <div className="otp">
          <input
            id="welcome-code"
            className="otp-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={LENGTH}
            autoFocus
            value={code}
            onChange={(e) => change(e.target.value)}
          />
          <span className="otp-cells" aria-hidden="true">
            {Array.from({ length: LENGTH }, (_, index) => (
              <span
                key={index}
                className={`otp-cell${index === Math.min(code.length, LENGTH - 1) ? " is-active" : ""}${
                  index < code.length ? " is-filled" : ""
                }`}
              >
                {code[index] ?? ""}
              </span>
            ))}
          </span>
        </div>
      </Field>
      <CodeExpiry sentAt={sentAt} />
      <div className="auth-links">
        <Button variant="link" onClick={onChangeEmail}>
          Change email
        </Button>
        <Button variant="link" onClick={onResend} disabled={busy !== null}>
          Resend code
        </Button>
      </div>
      {feedback}
      <Button
        variant="primary"
        size="large"
        className="auth-wide"
        type="submit"
        disabled={code.trim().length !== LENGTH || busy !== null}
      >
        <Icon name="check" />
        {busy === "verify" ? "Verifying…" : "Verify code"}
      </Button>
    </form>
  );
}
