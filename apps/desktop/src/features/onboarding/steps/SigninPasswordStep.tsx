import { useState, type ReactNode } from "react";

import { Button } from "../../../components/Button";
import { Icon } from "../../../components/Icon";
import { PasswordField } from "../../../components/PasswordField";
import { RecoveryKeyLink } from "../../lock/AuthLayout";
import type { Busy } from "./types";

type Props = {
  busy: Busy | null;
  feedback: ReactNode;
  onSubmit: (password: string) => void;
  onSendHint: () => void;
  onSwitchAccount: () => void;
  onForgotPassword: () => void;
};

/** Sign in, step 2: the master password. It lives only here, so it is gone when the step is left. */
export function SigninPasswordStep({ busy, feedback, onSubmit, onSendHint, onSwitchAccount, onForgotPassword }: Props) {
  const [password, setPassword] = useState("");

  return (
    <form
      className="auth-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (password && busy === null) onSubmit(password);
      }}
    >
      <PasswordField
        id="welcome-password"
        label="Master password"
        value={password}
        onChange={setPassword}
        autoComplete="current-password"
        placeholder="Enter master password"
        autoFocus
        large
        labelAction={<RecoveryKeyLink onClick={onForgotPassword} />}
      />

      <div className="auth-links">
        <Button variant="link" onClick={onSendHint} disabled={busy !== null}>
          Send my password hint
        </Button>
        <Button variant="link" onClick={onSwitchAccount}>
          Switch account
        </Button>
      </div>

      {feedback}
      <Button
        variant="primary"
        size="large"
        className="auth-wide"
        type="submit"
        disabled={password.length === 0 || busy !== null}
      >
        <Icon name="unlock" />
        {busy === "connect" ? "Unlocking…" : "Unlock vault"}
      </Button>
    </form>
  );
}
