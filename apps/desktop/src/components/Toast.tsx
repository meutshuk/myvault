import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { ToastContext, type Say } from "../lib/toast";
import "./toast.css";

type Message = { id: number; text: string; undo?: () => void };

const SHOW_MS = 4000;
/** Longer, since the person has to decide something. */
const SHOW_WITH_UNDO_MS = 8000;

/** Shows what anything inside it says with `useSay`, one message at a time. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<Message | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const count = useRef(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const say = useCallback<Say>((text, undo) => {
    window.clearTimeout(timer.current);
    count.current += 1;
    setMessage({ id: count.current, text, undo });
    timer.current = window.setTimeout(() => setMessage(null), undo ? SHOW_WITH_UNDO_MS : SHOW_MS);
  }, []);

  function undo() {
    window.clearTimeout(timer.current);
    setMessage(null);
    message?.undo?.();
  }

  return (
    <ToastContext value={say}>
      {children}
      {/* The region stays in the page while empty, so a screen reader announces what appears in it. */}
      <div className="toast-region" role="status">
        {message && (
          <div key={message.id} className="toast">
            <span>{message.text}</span>
            {message.undo && (
              <button type="button" onClick={undo}>
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext>
  );
}
