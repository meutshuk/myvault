import { useState, type ReactNode } from "react";

import { IconButton } from "./Button";

type Props = {
  label: string;
  value: string;
  /** Masked until revealed. */
  secret?: boolean;
  mono?: boolean;
  /** Shown instead of the dots when `secret`; for a card number, "•••• 4821". */
  mask?: string;
  onCopy?: (value: string) => void | Promise<unknown>;
  /** Replaces the value, e.g. a live one-time code. */
  children?: ReactNode;
};

/** A labelled value in an item, with a reveal toggle for secrets and a copy button. */
export function FieldRow({ label, value, secret = false, mono = false, mask, onCopy, children }: Props) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const shown = secret && !revealed ? (mask ?? "••••••••••••") : value;

  async function copy() {
    await onCopy?.(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="mv-fieldrow">
      <div className="mv-fieldrow-text">
        <span className="mv-fieldrow-label">{label}</span>
        {children ?? <span className={`mv-fieldrow-value${mono || secret ? " mono" : ""}`}>{shown}</span>}
      </div>
      <div className="mv-fieldrow-actions">
        {secret ? (
          <IconButton
            icon={revealed ? "eyeOff" : "eye"}
            label={`${revealed ? "Hide" : "Reveal"} ${label.toLowerCase()}`}
            aria-pressed={revealed}
            onClick={() => setRevealed((current) => !current)}
          />
        ) : null}
        {onCopy ? (
          <IconButton icon={copied ? "check" : "copy"} label={`Copy ${label.toLowerCase()}`} onClick={copy} />
        ) : null}
      </div>
    </div>
  );
}
