import { useCallback, useEffect, useRef, useState } from "react";

import { autofillActiveTab, type AutofillFailure } from "./activeTab";
import { send, type IndexEntry, type TrashEntry } from "./ipc";
import type { SortOrder } from "./items";

type SyncTime = { lastSyncedAt: number | null } | null;

type Loaded = { syncedAt: number | null; items: IndexEntry[]; trash: TrashEntry[] };

async function load(): Promise<Loaded> {
  // Note when the last sync was *before* reading, so a sync finishing in between is noticed.
  const sync = await send<SyncTime>({ type: "sync_status" }).catch(() => null);
  const [items, trash] = await Promise.all([
    send<IndexEntry[]>({ type: "list" }),
    send<TrashEntry[]>({ type: "trash_list" }),
  ]);
  return { syncedAt: sync?.lastSyncedAt ?? null, items, trash };
}

/** The decrypted list (names, usernames, addresses; never passwords) and what is in the trash.
 * Reloads on demand, and when a sync completes: the first sync after signing in finishes after
 * this popup opened, and a sync of another device's changes lands at any time. */
export function useItems() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const syncedAt = useRef<number | null | undefined>(undefined);

  const reload = useCallback((): Promise<void> => {
    latest.current += 1;
    const round = latest.current;
    return load()
      .catch(() => null)
      .then((next) => {
        if (round !== latest.current) return; // a newer request has the answer
        setFailed(next === null);
        if (next === null) return;
        syncedAt.current = next.syncedAt;
        setLoaded(next);
      });
  }, []);

  useEffect(() => {
    void reload();
    const timer = setInterval(() => {
      send<SyncTime>({ type: "sync_status" })
        .then((sync) => {
          if (sync && sync.lastSyncedAt !== syncedAt.current) void reload();
        })
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [reload]);

  return { items: loaded?.items ?? null, trash: loaded?.trash ?? NONE, failed, reload };
}

const NONE: TrashEntry[] = [];

/** The logins saved for the page the popup was opened on. */
export function useMatches(tabUrl: string | null, items: IndexEntry[] | null): IndexEntry[] {
  const [matches, setMatches] = useState<IndexEntry[]>([]);
  useEffect(() => {
    if (!tabUrl || !items) return;
    let live = true;
    send<IndexEntry[]>({ type: "matches", url: tabUrl })
      .then((found) => live && setMatches(found.filter((entry) => entry.item_type === "login")))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [tabUrl, items]);
  return matches;
}

const SORT_KEY = "myvault.sort";

/** How the list is sorted, remembered in this browser. */
export function useSortOrder(): [SortOrder, (order: SortOrder) => void] {
  const [order, setOrder] = useState<SortOrder>(() => (localStorage.getItem(SORT_KEY) === "name" ? "name" : "updated"));
  const change = useCallback((next: SortOrder) => {
    localStorage.setItem(SORT_KEY, next);
    setOrder(next);
  }, []);
  return [order, change];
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
