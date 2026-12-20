import { useCallback, useEffect, useRef, useState } from "react";

import { api, onSyncCompleted, onSyncFailed, toMessage, type SyncReport, type SyncStatus } from "../../lib/ipc";

export type SyncState = {
  status: SyncStatus | null;
  lastSyncedAt: Date | null;
  error: string | null;
  syncing: boolean;
  /** Files the last sync could not upload (too big, account full). They are tried again. */
  attachmentsBlocked: number;
  /** Files items refer to that this device has not downloaded yet. */
  attachmentsMissing: number;
};

function fileCounts(report: SyncReport | undefined) {
  return {
    attachmentsBlocked: report?.attachments_blocked ?? 0,
    attachmentsMissing: report?.attachments_missing ?? 0,
  };
}

/**
 * Tracks what the sidebar shows about sync: whether an account is connected,
 * when the last sync finished, and whether the last attempt failed.
 */
export function useSyncStatus(onCompleted?: () => void) {
  const [state, setState] = useState<SyncState>({
    status: null,
    lastSyncedAt: null,
    error: null,
    syncing: false,
    attachmentsBlocked: 0,
    attachmentsMissing: 0,
  });
  const completed = useRef(onCompleted);
  useEffect(() => {
    completed.current = onCompleted;
  }, [onCompleted]);

  const refreshStatus = useCallback(async () => {
    try {
      const status = await api.syncStatus();
      setState((current) => ({ ...current, status }));
    } catch {
      // The sidebar keeps showing the last known status.
    }
  }, []);

  const syncNow = useCallback(async () => {
    setState((current) => ({ ...current, syncing: true }));
    try {
      const report = await api.syncNow();
      setState((current) => ({
        ...current,
        ...fileCounts(report),
        syncing: false,
        error: null,
        lastSyncedAt: new Date(),
      }));
    } catch (err) {
      setState((current) => ({ ...current, syncing: false, error: toMessage(err) }));
    }
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const listeners = [
      onSyncCompleted((report) => {
        setState((current) => ({ ...current, ...fileCounts(report), error: null, lastSyncedAt: new Date() }));
        void refreshStatus();
        completed.current?.();
      }),
      onSyncFailed((message) => {
        setState((current) => ({ ...current, error: message }));
      }),
    ];
    return () => {
      for (const listener of listeners) listener.then((off) => off());
    };
  }, [refreshStatus]);

  return { ...state, syncNow, refreshStatus };
}
