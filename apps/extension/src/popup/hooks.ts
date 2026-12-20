import { useCallback, useEffect, useRef, useState } from "react";

import { autofillActiveTab, type AutofillFailure } from "./activeTab";
import { send, type IndexEntry } from "./ipc";

type SyncTime = { lastSyncedAt: number | null } | null;

/** The decrypted list (names, usernames, addresses; never passwords). Reloads on demand, and
 * when a sync completes: the first sync after signing in finishes after this popup opened,
 * and a sync of another device's changes lands at any time. */
export function useItems() {
  const [items, setItems] = useState<IndexEntry[] | null>(null);
  const [round, setRound] = useState(0);
  const loadedAfter = useRef<number | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      // Note when the last sync was *before* reading, so a sync finishing in between is noticed.
      const sync = await send<SyncTime>({ type: "sync_status" }).catch(() => null);
      loadedAfter.current = sync?.lastSyncedAt ?? null;
      const next = await send<IndexEntry[]>({ type: "list" });
      if (live) setItems(next);
    })().catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [round]);

  useEffect(() => {
    let live = true;
    const timer = setInterval(() => {
      send<SyncTime>({ type: "sync_status" })
        .then((sync) => {
          if (live && sync && sync.lastSyncedAt !== loadedAfter.current) setRound((n) => n + 1);
        })
        .catch(() => {});
    }, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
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

/** The Autofill button: run it for one item, and keep why it failed so the screen can say so. */
export function useAutofill(): { run: (itemId: string) => Promise<void>; failure: AutofillFailure | null } {
  const [failure, setFailure] = useState<AutofillFailure | null>(null);
  const run = useCallback(async (itemId: string) => {
    setFailure(null);
    const outcome = await autofillActiveTab(send, itemId);
    if (!outcome.ok) setFailure(outcome.reason);
  }, []);
  return { run, failure };
}
