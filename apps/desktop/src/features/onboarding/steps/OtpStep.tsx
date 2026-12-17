import { useState, type ReactNode } from "react";

import { Button } from "../../../components/Button";
import { Field } from "../../../components/Field";
import { Icon } from "../../../components/Icon";
import type { Busy } from "./types";

const LENGTH = 6;

type Props = {
  busy: Busy | null;
  feedback: ReactNode;
  /** Called with the six digits, as soon as they are typed or when the form is sent. */
  onVerify: (code: string) => void;
  onChangeEmail: () => void;
  onResend: () => void;
};

/** Create account, step 2: the six-digit code from the email. Owns what has been typed so far. */
export function OtpStep({ busy, feedback, onVerify, onChangeEmail, onResend }: Props) {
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
