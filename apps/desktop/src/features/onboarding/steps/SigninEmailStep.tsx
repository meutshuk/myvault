import type { ReactNode } from "react";

import { Button } from "../../../components/Button";
import { Icon } from "../../../components/Icon";
import { EmailField } from "../EmailField";
import type { Busy } from "./types";

type Props = {
  email: string;
  onEmailChange: (email: string) => void;
  busy: Busy | null;
  feedback: ReactNode;
  /** The email has no account; offer to make one with it. */
  unknownAccount: boolean;
  onCreateAccount: () => void;
  onSubmit: () => void;
};

/** Sign in, step 1: which account? */
export function SigninEmailStep({
  email,
  onEmailChange,
  busy,
  feedback,
  unknownAccount,
  onCreateAccount,
  onSubmit,
}: Props) {
  return (
    <form
      className="auth-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <EmailField label="Account email" value={email} onChange={onEmailChange} />

      {unknownAccount && (
        <div className="notice notice-warn">
          <Icon name="alert" />
          <div className="notice-body">
            <p>
              No account found for <strong>{email.trim()}</strong>.
            </p>
            <Button size="small" onClick={onCreateAccount}>
              Create an account with this email
            </Button>
          </div>
        </div>
      )}

      {feedback}
      <Button
        variant="primary"
        size="large"
        className="auth-wide"
        type="submit"
        disabled={email.trim().length === 0 || busy !== null}
      >
        <Icon name="forward" />
        {busy === "prelogin" ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}
