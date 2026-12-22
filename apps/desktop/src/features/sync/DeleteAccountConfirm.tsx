import { useRef, useState, type FormEvent } from "react";

import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorText } from "../../components/ErrorText";
import { Icon } from "../../components/Icon";
import { PasswordField } from "../../components/PasswordField";
import { api, toMessage } from "../../lib/ipc";

function explain(error: unknown): string {
  const message = toMessage(error);
  if (message === "invalid master password") return "That isn’t your master password.";
  if (message === "could not reach the sync server")
    return "Couldn’t reach the server, so nothing was deleted. Try again when you’re online.";
  if (message === "this sync server cannot delete accounts yet")
    return "This server can’t delete accounts yet, so nothing was deleted.";
  return message;
}

type Props = {
  email: string;
  onDeleted: () => void;
  onCancel: () => void;
};

/** Deleting is final, so it says what goes and asks for the master password. */
export function DeleteAccountConfirm({ email, onDeleted, onCancel }: Props) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.accountDelete(password);
      onDeleted();
    } catch (err) {
      setPassword("");
      setError(explain(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      role="alertdialog"
      tone="danger"
      labelledBy="delete-account-title"
      describedBy="delete-account-text"
      onEscape={() => {
        if (!busy) onCancel();
      }}
      initialFocus={cancel}
    >
      <form className="form-stack" onSubmit={submit}>
        <h2 id="delete-account-title" className="dialog-title">
          <Icon name="alert" size={20} />
          Delete {email} for good?
        </h2>
        <p id="delete-account-text" className="dialog-text">
          Every item and file in your account is deleted from the server and from this device. To
          keep them, cancel and use Import and export first. Your other devices stop syncing and
          keep their copy until you sign out on them.
        </p>
        <PasswordField
          id="delete-account-password"
          label="Master password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />
        {error && <ErrorText>{error}</ErrorText>}
        <div className="dialog-actions">
          <Button variant="danger-solid" type="submit" disabled={password.length === 0 || busy}>
            {busy ? "Deleting…" : "Delete account"}
          </Button>
          <Button ref={cancel} disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
