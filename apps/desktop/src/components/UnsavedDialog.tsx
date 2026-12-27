import { useRef, useState } from "react";

import type { useUnsavedGuard } from "../lib/unsaved";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

type Props = Pick<ReturnType<typeof useUnsavedGuard>, "pending" | "stay" | "discard" | "save">;

/** "Save your changes?", asked by whatever would close an editor. Escape keeps editing. */
export function UnsavedDialog({ pending, ...choices }: Props) {
  return pending ? <Question name={pending.name} {...choices} /> : null;
}

function Question({ name, stay, discard, save }: { name: string } & Omit<Props, "pending">) {
  const keep = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      role="alertdialog"
      labelledBy="unsaved-title"
      describedBy="unsaved-text"
      onEscape={stay}
      initialFocus={keep}
    >
      <h2 id="unsaved-title" className="dialog-title">
        Save your changes{name ? ` to ${name}` : ""}?
      </h2>
      <p id="unsaved-text" className="dialog-text">
        If you leave now, what you changed is lost.
      </p>
      <div className="dialog-actions">
        <Button variant="quiet" ref={keep} onClick={stay}>
          Keep editing
        </Button>
        <Button onClick={discard}>Discard</Button>
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void save();
          }}
        >
          Save changes
        </Button>
      </div>
    </Dialog>
  );
}
