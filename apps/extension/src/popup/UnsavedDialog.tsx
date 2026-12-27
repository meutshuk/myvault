import { useRef, useState } from "react";

import { Button, Dialog } from "../ui";
import type { useUnsavedGuard } from "./unsaved";

type Props = Pick<ReturnType<typeof useUnsavedGuard>, "pending" | "stay" | "discard" | "save">;

/** "Save your changes?", asked by whatever would close an editor. Escape keeps editing. */
export function UnsavedDialog({ pending, ...choices }: Props) {
  return pending ? <Question name={pending.name} {...choices} /> : null;
}

function Question({ name, stay, discard, save }: { name: string } & Omit<Props, "pending">) {
  const keep = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog labelledBy="unsaved-title" describedBy="unsaved-text" onEscape={stay} initialFocus={keep}>
      <h2 id="unsaved-title">Save your changes{name ? ` to ${name}` : ""}?</h2>
      <p id="unsaved-text">If you leave now, what you changed is lost.</p>
      <div className="mv-dialog-acts">
        <Button variant="ghost" ref={keep} onClick={stay}>
          Keep editing
        </Button>
        <Button variant="secondary" onClick={discard}>
          Discard
        </Button>
        <Button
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
