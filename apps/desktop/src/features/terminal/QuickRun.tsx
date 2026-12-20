import { useId } from "react";

import { QUICK_COMMANDS, quickRunBytes } from "./quickCommands";

type Props = {
  /** Chips do nothing until the shell is open. */
  disabled?: boolean;
  /** Receives the bytes for one chip; send them down the terminal's usual input path. */
  onSend: (bytes: Uint8Array) => void;
};

/** Hands the keyboard back to the terminal, so a chip click is not a dead end for typing. */
function focusTerminal(from: HTMLElement) {
  from
    .closest(".terminal-window")
    ?.querySelector<HTMLElement>(".terminal-panel:not([hidden]) .xterm-helper-textarea")
    ?.focus();
}

/** A row of one-click commands under the terminal, for the ones people type all the time. */
export function QuickRun({ disabled = false, onSend }: Props) {
  const labelId = useId();
  return (
    <div className="quick-run" role="group" aria-labelledby={labelId}>
      <span className="quick-run-label" id={labelId}>
        Quick run
      </span>
      {QUICK_COMMANDS.map((command) => (
        <button
          key={command}
          type="button"
          className={`quick-chip mono${command === "clear" ? " is-quiet" : ""}`}
          disabled={disabled}
          title={`Type ${command} and press Enter`}
          onClick={(event) => {
            onSend(quickRunBytes(command));
            focusTerminal(event.currentTarget);
          }}
        >
          {command}
        </button>
      ))}
    </div>
  );
}
