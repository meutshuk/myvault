import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/ipc";

type State = "idle" | "done" | "failed";

const LABEL: Record<State, string> = { idle: "Copy SSH", done: "Copied", failed: "Couldn’t copy" };
const ANNOUNCEMENT: Record<State, string> = {
  idle: "",
  done: "The SSH command was copied.",
  failed: "The SSH command could not be copied.",
};

/** How long "Copied" stays on the button before it reads "Copy SSH" again. */
const SHOW_RESULT_MS = 2000;

/**
 * Copies the `ssh` command for a saved host. The Rust core builds the text and puts it on the
 * clipboard (`item_copy_field`); the webview never touches the clipboard.
 */
export function CopySshButton({ hostId }: { hostId: string }) {
  const [state, setState] = useState<State>("idle");
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    let result: State = "done";
    try {
      await api.itemCopyField(hostId, "connect_command");
    } catch {
      result = "failed";
    }
    setState(result);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), SHOW_RESULT_MS);
  }

  return (
    <>
      <Button size="small" onClick={() => void copy()}>
        <Icon name={state === "done" ? "check" : "copy"} size={16} />
        {LABEL[state]}
      </Button>
      <span role="status" className="visually-hidden">
        {ANNOUNCEMENT[state]}
      </span>
    </>
  );
}
