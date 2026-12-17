// Keeps the local store and the server in step.
//
// Order each time: (1) push local changes with the version they were based on, (2) pull
// everything newer than the cursor, page after page. The rules match the desktop app
// (docs/ARCHITECTURE.md, "Accounts and sync"): the server's version wins a conflict and the
// local edit is kept as an explicit conflict copy, so nothing is silently lost; deletes are
// tombstones.
import { browser } from "wxt/browser";

import { ApiError, type Api, type RawItem } from "./api";
import type { VaultIndex } from "./index";
import { SessionError, type VaultSession } from "./session";
import type { ItemRecord, ItemStore } from "./store";

export const SYNC_ALARM = "sync-vault";
export const CONFLICT_SUFFIX = " (conflict copy)";

export type SyncReport = {
  pushed: number;
  pulled: number;
  conflicts: number;
  /** The server could not be reached; local changes stay queued. */
  offline: boolean;
};

export type SyncStatus = {
  syncing: boolean;
  lastSyncedAt: number | null;
  /** Local changes not on the server yet. */
  pending: number;
  offline: boolean;
};

type Deps = {
  session: VaultSession;
  api: Api;
  store: ItemStore;
  index: VaultIndex;
  now?: () => number;
};

function clean(item: RawItem): ItemRecord {
  return { ...item, dirty: 0 };
}

function isOffline(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.status === 0) || (error instanceof SessionError && error.code === "network")
  );
}

export class SyncEngine {
  private running: Promise<SyncReport> | null = null;
  private lastSyncedAt: number | null = null;
  private offline = false;

  constructor(private readonly deps: Deps) {}

  async status(): Promise<SyncStatus> {
    return {
      syncing: this.running !== null,
      lastSyncedAt: this.lastSyncedAt,
      pending: (await this.deps.store.dirty()).length,
      offline: this.offline,
    };
  }

  /** Starts the periodic sync and runs one now. Call when the vault opens. */
  async start(): Promise<void> {
    await browser.alarms.create(SYNC_ALARM, { periodInMinutes: 1 });
    void this.syncNow().catch(() => {});
  }

  async stop(): Promise<void> {
    await browser.alarms.clear(SYNC_ALARM);
  }

  handleAlarm(name: string): void {
    if (name === SYNC_ALARM) void this.syncNow().catch(() => {});
  }

  /** Runs a sync, or joins the one already running. */
  syncNow(): Promise<SyncReport> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<SyncReport> {
    const report: SyncReport = { pushed: 0, pulled: 0, conflicts: 0, offline: false };
    try {
      await this.push(report);
      // A conflict leaves a copy to push; one more pass sends it.
      if (report.conflicts > 0) await this.push(report);
      await this.pull(report);
      this.offline = false;
      this.lastSyncedAt = (this.deps.now ?? Date.now)();
    } catch (error) {
      if (!isOffline(error)) throw error;
      this.offline = true;
      report.offline = true;
    }
    return report;
  }

  private async push(report: SyncReport): Promise<void> {
    const { session, api, store, index } = this.deps;
    for (const record of await store.dirty()) {
      try {
        const saved = await session.authorized((token) =>
          api.putItem(token, record.id, {
            item_type: record.item_type,
            ciphertext: record.ciphertext,
            nonce: record.nonce,
            base_version: record.version === 0 ? null : record.version,
            deleted: record.deleted,
          }),
        );
        await store.put(clean(saved));
        index.apply(clean(saved), session.unlocked());
        report.pushed += 1;
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          await this.resolveConflict(record, error.detail, report);
        } else if (isOffline(error) || error instanceof SessionError) {
          throw error;
        }
        // Anything else (the server refused this one item): leave it queued, go on.
      }
    }
  }

  /** The server's copy wins. The local edit is saved as a new item so it is not lost. */
  private async resolveConflict(local: ItemRecord, detail: unknown, report: SyncReport): Promise<void> {
    const { session, store, index } = this.deps;
    const vault = session.unlocked();
    const current = (detail as { current?: RawItem | null } | null)?.current ?? null;

    if (!current) {
      // The server has no such item, so the local one goes up as new.
      await store.put({ ...local, version: 0 });
      return;
    }
    await store.put(clean(current));
    index.apply(clean(current), vault);
    if (local.deleted) return; // a local delete loses to a newer server edit

    try {
      const copyId = crypto.randomUUID();
      const sealed = JSON.parse(
        vault.encrypt_copy(local.id, local.item_type, local.ciphertext, local.nonce, copyId, CONFLICT_SUFFIX),
      ) as { ciphertext: string; nonce: string };
      const copy: ItemRecord = {
        id: copyId,
        item_type: local.item_type,
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        version: 0,
        deleted: false,
        updated_at: new Date((this.deps.now ?? Date.now)()).toISOString(),
        dirty: 1,
      };
      await store.put(copy);
      index.apply(copy, vault);
      report.conflicts += 1;
    } catch {
      // The local edit cannot be read (damaged); the server's copy is kept.
    }
  }

  private async pull(report: SyncReport): Promise<void> {
    const { session, api, store, index } = this.deps;
    let cursor = await store.cursor();
    for (;;) {
      const since = cursor ?? undefined;
      const page = await session.authorized((token) => api.listItems(token, since));
      if (page.items.length === 0) break;
      const vault = session.unlocked();
      for (const item of page.items) {
        const local = await store.get(item.id);
        if (local?.dirty) continue; // a change of ours is waiting; the next push settles it
        if (local && local.version >= item.version) continue;
        await store.put(clean(item));
        index.apply(clean(item), vault);
        report.pulled += 1;
      }
      if (page.cursor === cursor) break; // no progress; do not loop forever
      cursor = page.cursor;
      await store.setCursor(cursor);
    }
  }
}
