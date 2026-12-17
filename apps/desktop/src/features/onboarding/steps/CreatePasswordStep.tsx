import { useState, type ReactNode } from "react";

import { Button } from "../../../components/Button";
import { Icon } from "../../../components/Icon";
import { Complexity } from "../../../components/PasswordComplexity";
import { PasswordField } from "../../../components/PasswordField";
import { TextField } from "../../../components/Field";
import type { Busy } from "./types";

const MIN_LENGTH = 8;

type Props = {
  email: string;
  busy: Busy | null;
  feedback: ReactNode;
  onSubmit: (password: string, hint: string) => void;
};

/**
 * Create account, step 3: choose the master password. The password, its confirmation and the hint
 * live only here, so they are gone the moment the step is left.
 */
export function CreatePasswordStep({ email, busy, feedback, onSubmit }: Props) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [hint, setHint] = useState("");

  const tooShort = password.length > 0 && password.length < MIN_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== password;
  const ready = password.length >= MIN_LENGTH && password === confirm;

  return (
    <form
      className="auth-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && busy === null) onSubmit(password, hint);
      }}
    >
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

      <TextField
        id="welcome-hint"
        label="Password hint (optional)"
        placeholder="A memory trigger, not your password"
        value={hint}
        onChange={(e) => setHint(e.target.value)}
      />

      <div className="notice">
        <Icon name="shieldCheck" />
        <p>
          <strong>Zero-knowledge security.</strong> Your master password is never sent to the server, so nobody can
          reset it for you. Next, you’ll save a recovery kit: the only way back in if you forget it.
        </p>
      </div>

      {tooShort && <p className="hint">Use at least {MIN_LENGTH} characters.</p>}
      {mismatch && <p className="hint">Those passwords don't match yet.</p>}
      {feedback}

      <Button variant="primary" size="large" className="auth-wide" type="submit" disabled={!ready || busy !== null}>
        <Icon name="addModerator" />
        {busy === "connect" ? "Creating vault…" : "Create encrypted vault"}
      </Button>
    </form>
  );
}
