import { useCallback, useEffect, useRef, useState } from "react";

import { api, toMessage, type FolderEntry, type ItemIndexEntry, type TrashEntry } from "../../lib/ipc";
import { useSyncStatus } from "../sync/useSyncStatus";

type Contents = { items: ItemIndexEntry[]; folders: FolderEntry[]; trash: TrashEntry[] };

const EMPTY: Contents = { items: [], folders: [], trash: [] };

async function read(): Promise<Contents> {
  const [items, folders, trash] = await Promise.all([api.itemList(), api.folderList(), api.trashList()]);
  return { items, folders, trash };
}

/**
 * What the vault holds, without a single secret: the items, folders and trash. It is loaded
 * once, again when a sync brings changes, and synced when the app opens or comes back.
 */
export function useVault() {
  const [contents, setContents] = useState(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Changes on every reload, so an open item can show what has just arrived. */
  const [revision, setRevision] = useState(0);

  const show = useCallback((next: Contents) => {
    setContents(next);
    setError(null);
    setLoaded(true);
    setRevision((current) => current + 1);
  }, []);

  const reload = useCallback(async () => {
    try {
      show(await read());
    } catch (err) {
      setError(toMessage(err));
      setLoaded(true);
    }
  }, [show]);

  useEffect(() => {
    let active = true;
    read()
      .then((next) => {
        if (active) show(next);
      })
      .catch((err) => {
        if (!active) return;
        setError(toMessage(err));
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [show]);

  const sync = useSyncStatus(reload);
  const syncing = sync.status?.configured ?? false;
  const syncNow = useRef(sync.syncNow);
  useEffect(() => {
    syncNow.current = sync.syncNow;
  }, [sync.syncNow]);

  useEffect(() => {
    if (!syncing) return;
    void syncNow.current();
    // A window on a computer gets the focus back; an app on a phone becomes visible again.
    const onFocus = () => void syncNow.current();
    const onVisible = () => {
      if (document.visibilityState === "visible" && !document.hasFocus()) void syncNow.current();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [syncing]);

  /** Something was changed here: show it, and send it when an account is connected. */
  const changed = useCallback(async () => {
    await reload();
    if (syncing) void syncNow.current();
  }, [reload, syncing]);

  return { ...contents, loaded, error, revision, reload, changed, sync };
}
