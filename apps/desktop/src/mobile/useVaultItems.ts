import { useCallback, useEffect, useRef, useState } from "react";

import { api, toMessage, type FolderEntry, type ItemIndexEntry } from "../lib/ipc";
import { useSyncStatus } from "../features/sync/useSyncStatus";

/**
 * The vault's item index and folders, kept fresh: loaded once, reloaded when a sync brings
 * changes, and synced when the app opens and when it comes back to the front.
 */
export function useVaultItems() {
  const [items, setItems] = useState<ItemIndexEntry[]>([]);
  const [folders, setFolders] = useState<FolderEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Changes on every reload, so an open item can pick up files that have just arrived. */
  const [revision, setRevision] = useState(0);

  const reload = useCallback(async () => {
    try {
      const [loadedItems, loadedFolders] = await Promise.all([api.itemList(), api.folderList()]);
      setItems(loadedItems);
      setFolders(loadedFolders);
      setError(null);
      setRevision((current) => current + 1);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setLoaded(true);
    }
  }, []);

  const sync = useSyncStatus(reload);
  const configured = sync.status?.configured ?? false;
  const syncNowRef = useRef(sync.syncNow);
  useEffect(() => {
    syncNowRef.current = sync.syncNow;
  }, [sync.syncNow]);

  useEffect(() => {
    let active = true;
    Promise.all([api.itemList(), api.folderList()])
      .then(([loadedItems, loadedFolders]) => {
        if (!active) return;
        setItems(loadedItems);
        setFolders(loadedFolders);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!configured) return;
    void syncNowRef.current();
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncNowRef.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [configured]);

  return { items, folders, loaded, error, revision, reload, sync };
}
