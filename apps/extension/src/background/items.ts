// What the popup and the page do with items: list, view, create, edit, delete. Every write
// is encrypted by the WebAssembly core, saved locally as a pending change, and then synced.
import type { Core } from "./core";
import type { IndexEntry, VaultIndex } from "./index";
import type { VaultSession } from "./session";
import type { ItemRecord, ItemStore } from "./store";
import type { SyncEngine } from "./sync";

export class ItemNotFoundError extends Error {
  constructor() {
    super("item not found");
    this.name = "ItemNotFoundError";
  }
}

/** An item of the trash. `days_left` is how long until it is removed for good. */
export type TrashEntry = IndexEntry & { days_left: number };

type Deps = {
  core: () => Promise<Core>;
  session: VaultSession;
  store: ItemStore;
  index: VaultIndex;
  sync: SyncEngine;
  now?: () => number;
};

export class ItemsService {
  constructor(private readonly deps: Deps) {}

  /** Rebuilds the in-memory list from the local store. Call when the vault opens. */
  async loadIndex(): Promise<void> {
    const { session, store, index } = this.deps;
    index.rebuild(await store.all(), session.unlocked());
  }

  list(): IndexEntry[] {
    this.deps.session.unlocked();
    return this.deps.index.list();
  }

  /** One item in full, without SSH private keys or passphrases, and only the dates of old passwords. */
  async view(id: string): Promise<Record<string, unknown>> {
    const { session, store } = this.deps;
    const record = await store.get(id);
    if (!record || record.deleted) throw new ItemNotFoundError();
    return JSON.parse(session.unlocked().view(id, record.item_type, record.ciphertext, record.nonce)) as Record<
      string,
      unknown
    >;
  }

  /** The one-time code for a login, for the given time (seconds since 1970). */
  async totp(id: string, unixSeconds: number): Promise<{ code: string; period: number; remaining_secs: number }> {
    const { session, store } = this.deps;
    const record = await store.get(id);
    if (!record || record.deleted) throw new ItemNotFoundError();
    return JSON.parse(
      session.unlocked().totp_code(id, record.item_type, record.ciphertext, record.nonce, unixSeconds),
    ) as { code: string; period: number; remaining_secs: number };
  }

  /** Makes a new item from its fields (`{type: "login", name, ...}`) and returns its id. */
  async create(fields: Record<string, unknown>): Promise<string> {
    const { session, store, index } = this.deps;
    const vault = session.unlocked();
    const id = crypto.randomUUID();
    const sealed = JSON.parse(vault.encrypt_new(id, JSON.stringify(fields))) as {
      item_type: string;
      ciphertext: string;
      nonce: string;
    };
    const record = {
      id,
      item_type: sealed.item_type,
      ciphertext: sealed.ciphertext,
      nonce: sealed.nonce,
      version: 0,
      deleted: false,
      updated_at: this.iso(),
      dirty: 1 as const,
    };
    await store.put(record);
    index.apply(record, vault);
    this.kickSync();
    return id;
  }

  /**
   * Changes some fields of an item. Everything else in it, even fields this version does not know,
   * stays, and a replaced password goes to the login's history. An item that went to the trash
   * meanwhile comes back.
   */
  async update(id: string, edit: Record<string, unknown>): Promise<void> {
    const changes = JSON.stringify(edit);
    await this.reseal(id, (vault, r) => vault.encrypt_patch(id, r.item_type, r.ciphertext, r.nonce, changes, this.seconds()));
  }

  /** The trash, last changed first. */
  async listTrash(): Promise<TrashEntry[]> {
    this.deps.session.unlocked();
    const core = await this.deps.core();
    return this.deps.index
      .trash()
      .map((entry) => ({ ...entry, days_left: core.trash_days_left(Date.parse(entry.updated_at) / 1000, this.seconds()) }))
      .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
  }

  async moveToTrash(id: string): Promise<void> {
    await this.reseal(id, (vault, r) => vault.encrypt_trashed(id, r.item_type, r.ciphertext, r.nonce, this.seconds()));
  }

  async restore(id: string): Promise<void> {
    this.inTrash(id);
    await this.reseal(id, (vault, r) => vault.encrypt_restored(id, r.item_type, r.ciphertext, r.nonce));
  }

  /** Deletes an item of the trash for good. */
  async removeForever(id: string): Promise<void> {
    this.inTrash(id);
    await this.remove(id);
  }

  /** Deletes the whole trash for good and returns how many items that was. */
  async emptyTrash(): Promise<number> {
    this.deps.session.unlocked();
    const entries = this.deps.index.trash();
    for (const { id } of entries) await this.remove(id);
    return entries.length;
  }

  /** The names of the SSH hosts that sign in with this login or key. */
  async usedBy(id: string): Promise<string[]> {
    const names: string[] = [];
    for (const entry of this.list().filter(({ item_type }) => item_type === "ssh_host")) {
      const auth = (await this.view(entry.id)).auth as { key_item_id?: string; login_item_id?: string } | undefined;
      if (auth?.key_item_id === id || auth?.login_item_id === id) names.push(entry.name);
    }
    return names;
  }

  /** The password of a login that was replaced at `changedAt`, one of the dates `view` gives. */
  async oldPassword(id: string, changedAt: number): Promise<string> {
    const { session, store } = this.deps;
    const record = await store.get(id);
    if (!record || record.deleted) throw new ItemNotFoundError();
    return session.unlocked().old_password(id, record.item_type, record.ciphertext, record.nonce, changedAt);
  }

  async clearOldPasswords(id: string): Promise<void> {
    if (!this.deps.index.get(id)) throw new ItemNotFoundError();
    await this.reseal(id, (vault, r) => vault.encrypt_without_old_passwords(id, r.item_type, r.ciphertext, r.nonce));
  }

  private inTrash(id: string): void {
    this.deps.session.unlocked();
    if (!this.deps.index.trash().some((entry) => entry.id === id)) throw new ItemNotFoundError();
  }

  /** Saves an item again as `seal` encrypts it, as a change to sync. */
  private async reseal(id: string, seal: (vault: ReturnType<VaultSession["unlocked"]>, record: ItemRecord) => string): Promise<void> {
    const { session, store, index } = this.deps;
    const vault = session.unlocked();
    const saved = await store.change(id, (record) => {
      if (!record || record.deleted) throw new ItemNotFoundError();
      const { ciphertext, nonce } = JSON.parse(seal(vault, record)) as { ciphertext: string; nonce: string };
      return { ...record, ciphertext, nonce, updated_at: this.iso(), dirty: 1 };
    });
    if (saved) index.apply(saved, vault);
    this.kickSync();
  }

  /** Deletes an item. An item the server never saw just disappears; otherwise a tombstone is sent. */
  async remove(id: string): Promise<void> {
    const { store, index } = this.deps;
    this.deps.session.unlocked();
    await store.change(id, (record) => {
      if (!record || record.deleted) throw new ItemNotFoundError();
      return record.version === 0 ? null : { ...record, deleted: true, updated_at: this.iso(), dirty: 1 };
    });
    index.remove(id);
    this.kickSync();
  }

  private iso(): string {
    return new Date((this.deps.now ?? Date.now)()).toISOString();
  }

  private seconds(): number {
    return Math.floor((this.deps.now ?? Date.now)() / 1000);
  }

  private kickSync(): void {
    void this.deps.sync.syncNow().catch(() => {});
  }
}
