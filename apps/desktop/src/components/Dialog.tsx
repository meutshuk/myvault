import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import "./dialog.css";

type Props = {
  labelledBy: string;
  describedBy?: string;
  /** alertdialog for a warning that needs a decision, dialog otherwise. */
  role?: "dialog" | "alertdialog";
  tone?: "neutral" | "danger";
  /** What Escape does: always the safe choice. */
  onEscape: () => void;
  /** Element to focus first; the dialog itself when omitted. */
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
};

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** A modal that keeps focus inside itself, closes on Escape and gives focus back when it goes. */
export function Dialog({
  labelledBy,
  describedBy,
  role = "dialog",
  tone = "neutral",
  onEscape,
  initialFocus,
  className,
  children,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (initialFocus?.current ?? ref.current)?.focus();
    return () => previous?.focus();
  }, [initialFocus]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
      return;
    }
    if (event.key !== "Tab" || !ref.current) return;
    const focusable = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === ref.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="dialog-backdrop">
      <div
        ref={ref}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        className={`dialog dialog-${tone}${className ? ` ${className}` : ""}`}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
