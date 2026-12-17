import { useCallback, useEffect, useRef, useState } from "react";

import { send, type IndexEntry } from "./ipc";

/** The decrypted list (names, usernames, addresses; never passwords). Reloads on demand. */
export function useItems() {
  const [items, setItems] = useState<IndexEntry[] | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    send<IndexEntry[]>({ type: "list" })
      .then((next) => live && setItems(next))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [round]);
  return { items, reload: useCallback(() => setRound((n) => n + 1), []) };
}

export type Totp = { code: string; period: number; remaining_secs: number };

/** A live one-time code: asks for a fresh one when the current one runs out. */
export function useTotp(id: string, enabled: boolean): Totp | null {
  const [totp, setTotp] = useState<Totp | null>(null);
  const remaining = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () =>
      send<Totp>({ type: "totp", id })
        .then((next) => {
          if (!live) return;
          remaining.current = next.remaining_secs;
          setTotp(next);
        })
        .catch(() => live && setTotp(null));
    void load();
    const timer = setInterval(() => {
      remaining.current -= 1;
      if (remaining.current <= 0) {
        void load();
      } else {
        setTotp((current) => (current ? { ...current, remaining_secs: remaining.current } : current));
      }
    }, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [id, enabled]);

  return enabled ? totp : null;
}
