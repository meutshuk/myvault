import { useId, useRef, useState } from "react";

import { Button } from "./Button";
import { Dialog } from "./Dialog";

export type Confirmation = {
  title: string;
  text: string;
  action: string;
  /** Red for what cannot be undone, plain for the rest. */
  tone?: "danger" | "primary";
  /** It stays open and shows the error's message if this fails. */
  run: () => Promise<void>;
};

/** Asks before something, starting on the safe choice. */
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
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  }

  return (
    <Dialog labelledBy={`${id}-title`} describedBy={`${id}-text`} onEscape={onClose} initialFocus={cancel}>
      <h2 id={`${id}-title`}>{title}</h2>
      <p id={`${id}-text`}>{text}</p>
      {error ? (
        <p className="mv-note mv-note-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mv-dialog-acts">
        <Button ref={cancel} variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant={tone} disabled={busy} onClick={() => void confirm()}>
          {action}
        </Button>
      </div>
    </Dialog>
  );
}
