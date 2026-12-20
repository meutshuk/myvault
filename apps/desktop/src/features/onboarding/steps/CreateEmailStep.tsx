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
  onSubmit: () => void;
};

/** Create account, step 1: ask for the email a code is sent to. */
export function CreateEmailStep({ email, onEmailChange, busy, feedback, onSubmit }: Props) {
  return (
    <form
      className="auth-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <EmailField label="Work or personal email" value={email} onChange={onEmailChange} />
      {feedback}
      <Button
        variant="primary"
        size="large"
        className="auth-wide"
        type="submit"
        disabled={email.trim().length === 0 || busy !== null}
      >
        <Icon name="mail" />
        {busy === "code" ? "Sending code…" : "Continue"}
      </Button>
    </form>
  );
}
