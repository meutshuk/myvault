import { useId, type ReactNode } from "react";

import { cx } from "../lib/cx";
import { Button } from "./Button";
import "./confirm-panel.css";

type Props = {
  /** card sits under an item's header, compact inside a list row, inline beside a file. */
  variant?: "card" | "compact" | "inline";
  question: ReactNode;
  confirmLabel: string;
  /** Shown on the confirm button while busy. */
  busyLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  /** alertdialog asks for a decision; alert only announces it. */
  role?: "alertdialog" | "alert";
  /** A name for assistive tech when the question alone is not specific enough. */
  label?: string;
  /** Start on the safe choice, so pressing Enter right away never deletes anything. */
  focusCancel?: boolean;
};

/** Asks before something that cannot be undone, with the safe choice always one click away. */
export function ConfirmPanel({
  variant = "card",
  question,
  confirmLabel,
  busyLabel,
  cancelLabel = "Keep it",
  onConfirm,
  onCancel,
  busy = false,
  role = "alertdialog",
  label,
  focusCancel = false,
}: Props) {
  const questionId = useId();
  const Question = variant === "inline" ? "span" : "p";
  return (
    <div
      className={cx("confirm-panel", `is-${variant}`)}
      role={role}
      aria-label={label}
      aria-labelledby={label ? undefined : questionId}
    >
      <Question id={questionId}>{question}</Question>
      <div className="confirm-actions">
        <Button variant="danger-solid" size="small" disabled={busy} onClick={onConfirm}>
          {busy && busyLabel ? busyLabel : confirmLabel}
        </Button>
        <Button size="small" onClick={onCancel} autoFocus={focusCancel}>
          {cancelLabel}
        </Button>
      </div>
    </div>
  );
}
