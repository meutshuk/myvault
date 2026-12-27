import { useState, type ReactNode } from "react";

import { IconButton } from "./Button";
import { Secret } from "./Secret";

type Props = {
  label: string;
  value: string;
  /** What the buttons call it, when that is not the label: "Copy username". */
  noun?: string;
  /** Masked until shown. */
  secret?: boolean;
  mono?: boolean;
  /** Shown instead of the dots when `secret`; for a card number, "•••• 4821". */
  mask?: string;
  onCopy?: () => void;
  /** Replaces the value, e.g. a live one-time code. */
  children?: ReactNode;
};

/** A labelled value in an item, with a show button for secrets and a copy button. */
export function FieldRow({ label, value, noun = label.toLowerCase(), secret = false, mono = false, mask, onCopy, children }: Props) {
  const [shown, setShown] = useState(false);

  return (
    <div className="mv-fieldrow">
      <div className="mv-fieldrow-text">
        <span className="mv-fieldrow-label">{label}</span>
        {children ??
          (value === "" ? (
            <span className="mv-fieldrow-value is-unset">Not set</span>
          ) : (
            <span className={`mv-fieldrow-value${mono || secret ? " mono" : ""}`}>
              {!secret ? value : shown ? <Secret value={value} /> : (mask ?? "••••••••••••")}
            </span>
          ))}
      </div>
      {value === "" ? null : (
        <div className="mv-fieldrow-actions">
          {secret ? (
            <IconButton
              icon={shown ? "eyeOff" : "eye"}
              label={`${shown ? "Hide" : "Show"} ${noun}`}
              aria-pressed={shown}
              onClick={() => setShown((current) => !current)}
            />
          ) : null}
          {onCopy ? <IconButton icon="copy" label={`Copy ${noun}`} onClick={onCopy} /> : null}
        </div>
      )}
    </div>
  );
}
