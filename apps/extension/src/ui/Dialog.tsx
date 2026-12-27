import { useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";

type Props = {
  labelledBy: string;
  describedBy: string;
  /** What Escape does: always the safe choice. */
  onEscape: () => void;
  /** Focused first: always the safe choice. */
  initialFocus: RefObject<HTMLElement | null>;
  children: ReactNode;
};

const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled])";

/** A question over the popup. It keeps focus inside itself, closes on Escape and gives focus back. */
export function Dialog({ labelledBy, describedBy, onEscape, initialFocus, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    initialFocus.current?.focus();
    return () => previous?.focus();
  }, [initialFocus]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      // Without this the browser closes the whole popup.
      event.preventDefault();
      event.stopPropagation();
      onEscape();
      return;
    }
    if (event.key !== "Tab" || !ref.current) return;
    const focusable = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  return (
    <div className="mv-scrim">
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="mv-dialog"
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
