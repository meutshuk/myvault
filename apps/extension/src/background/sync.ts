// Keeps the local store and the server in step.
//
// Order each time: (1) push local changes with the version they were based on, (2) pull
// everything newer than the cursor, page after page. The rules match the desktop app
// (docs/ARCHITECTURE.md, "Accounts and sync"): the server's version wins a conflict and the
// local edit is kept as an explicit conflict copy, so nothing is silently lost; deletes are
// tombstones.
import { browser } from "wxt/browser";

import { ApiError, tokenTime, type Api, type RawItem } from "./api";
import type { Core } from "./core";
import type { ListEntry, VaultIndex } from "./index";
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
  core: () => Promise<Core>;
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
      await this.clearOldTrash(); // after the pull, so an item another device just restored stays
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
    const { session, api, store } = this.deps;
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
        await this.accepted(record, clean(saved));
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

  /**
   * The server took `sent` and holds it as `saved`. If the person changed the item again while
   * it was on its way, that change stays queued, now on top of the version just saved.
   */
  private async accepted(sent: ItemRecord, saved: ItemRecord): Promise<void> {
    const { session, store, index } = this.deps;
    if (session.status().state === "signed_out") return; // the store was emptied meanwhile
    const kept = await store.change(sent.id, (now) => {
      // A new item removed here before the server's answer: the server has to be told.
      if (!now) return { ...saved, deleted: true, dirty: 1 };
      if (now.nonce !== sent.nonce || now.deleted !== sent.deleted) return { ...now, version: saved.version };
      return saved;
    });
    if (kept) index.apply(kept, session.unlocked());
  }

  /** The server's copy wins. The local edit is saved as a new item so it is not lost. */
  private async resolveConflict(sent: ItemRecord, detail: unknown, report: SyncReport): Promise<void> {
    const { session, store, index } = this.deps;
    const vault = session.unlocked();
    // Read again: the person may have edited it while the server was answering.
    const local = (await store.get(sent.id)) ?? sent;
    const current = (detail as { current?: RawItem | null } | null)?.current ?? null;

    if (!current) {
      // The server has no such item, so the local one goes up as new.
      await store.put({ ...local, version: 0 });
      return;
    }
    await store.put(clean(current));
    const discarded = local.deleted || this.isTrashed(local);
    index.apply(clean(current), vault);
    if (discarded) return; // deleting or trashing it here loses to a newer server edit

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

  private isTrashed(record: ItemRecord): boolean {
    try {
      const entry = this.deps.session.unlocked().list_entry(record.id, record.item_type, record.ciphertext, record.nonce);
      return (JSON.parse(entry) as ListEntry).trashed_at != null;
    } catch {
      return false;
    }
  }

  /**
   * Deletes for good what has been in the trash for 30 days. Both times are the server's (the
   * stamp on an item it holds, and its clock from the access token), so this device's clock takes
   * no part. The delete is sent with the next sync.
   */
  private async clearOldTrash(): Promise<void> {
    const { session, store, index } = this.deps;
    if (session.status().state !== "unlocked" || index.trash().length === 0) return;
    const now = tokenTime(await session.token());
    if (now === null) return;
    const core = await this.deps.core();
    for (const { id } of index.trash()) {
      const removed = await store.change(id, (record) => {
        if (!record || record.dirty || record.deleted) return undefined;
        if (core.trash_days_left(Date.parse(record.updated_at) / 1000, now) > 0) return undefined;
        return { ...record, deleted: true, dirty: 1 };
      });
      if (removed) index.remove(id);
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
        const applied = await store.change(item.id, (local) => {
          if (local?.dirty) return undefined; // a change of ours is waiting; the next push settles it
          if (local && local.version >= item.version) return undefined;
          return clean(item);
        });
        if (!applied) continue;
        index.apply(applied, vault);
        report.pulled += 1;
      }
      if (page.cursor === cursor) break; // no progress; do not loop forever
      cursor = page.cursor;
      await store.setCursor(cursor);
    }
  }
}
