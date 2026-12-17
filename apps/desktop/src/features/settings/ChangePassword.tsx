import { useEffect, useState, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { Complexity } from "../../components/PasswordComplexity";
import { PasswordField } from "../../components/PasswordField";
import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { api, toMessage } from "../../lib/ipc";

const MIN_LENGTH = 8;

function explain(error: unknown): string {
  const message = toMessage(error);
  if (message === "invalid master password") return "That isn’t your current master password.";
  if (message === "invalid input") return "Choose a new master password that is different from the current one.";
  return message;
}

/**
 * Changes the master password. Nothing is re-encrypted: the vault's key is re-wrapped under
 * the new password, so this is quick, and it needs the server, which signs out other devices.
 */
export function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .syncStatus()
      .then((status) => {
        if (active) setSynced(status.configured);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const ready =
    current.length > 0 && next.length >= MIN_LENGTH && next === confirm && next !== current && !busy;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await api.accountChangePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      setDone(true);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="settings-subsection" aria-labelledby="change-password-title" onSubmit={submit}>
      <h3 id="change-password-title" className="settings-subsection-title">
        Change master password
      </h3>
      <p className="settings-help">
        Your items stay as they are; only the password that opens them changes.
      </p>
      {synced && (
        <div className="notice notice-warn">
          <Icon name="alert" />
          <p>Your other devices will be signed out. Sign in again on each with the new password.</p>
        </div>
      )}

      <PasswordField
        id="current-password"
        label="Current master password"
        value={current}
        onChange={setCurrent}
        autoComplete="current-password"
      />
      <PasswordField
        id="new-password"
        label="New master password"
        icon="lock"
        value={next}
        onChange={setNext}
        autoComplete="new-password"
      />
      <PasswordField
        id="confirm-new-password"
        label="Confirm new master password"
        icon="lock"
        value={confirm}
        onChange={setConfirm}
        autoComplete="new-password"
      />
      <Complexity password={next} confirm={confirm} />

      {error && (
        <ErrorText>
          {error}
        </ErrorText>
      )}
      {done && (
        <p className="success-text" role="status">
          Master password changed.{synced ? " Your other devices were signed out." : ""}
        </p>
      )}
      <div className="form-actions">
        <Button variant="primary" type="submit" disabled={!ready}>
          {busy ? "Changing…" : "Change master password"}
        </Button>
      </div>
    </form>
  );
}
