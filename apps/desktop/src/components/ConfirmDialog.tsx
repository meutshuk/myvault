import { useId, useRef, useState, type ReactNode } from "react";

import { toMessage } from "../lib/ipc";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { ErrorText } from "./ErrorText";

export type Confirmation = {
  title: string;
  text: ReactNode;
  action: string;
  /** Red for what cannot be undone, plain for the rest. */
  tone?: "danger" | "primary";
  run: () => Promise<void>;
};

/** Asks before something, starting on the safe choice. It stays open if the action fails. */
export function ConfirmDialog({ title, text, action, tone = "danger", run, onClose }: Confirmation & { onClose: () => void }) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await run();
      onClose();
    } catch (err) {
      setError(toMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      role="alertdialog"
      labelledBy={`${id}-title`}
      describedBy={`${id}-text`}
      onEscape={onClose}
      initialFocus={cancel}
    >
      <h2 id={`${id}-title`} className="dialog-title">
        {title}
      </h2>
      <p id={`${id}-text`} className="dialog-text">
        {text}
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="dialog-actions">
        <Button ref={cancel} onClick={onClose}>
          Cancel
        </Button>
        <Button variant={tone === "danger" ? "danger-solid" : "primary"} disabled={busy} onClick={() => void confirm()}>
          {action}
        </Button>
      </div>
    </Dialog>
  );
}
