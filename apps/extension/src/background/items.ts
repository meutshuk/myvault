// What the popup and the page do with items: list, view, create, edit, delete. Every write
// is encrypted by the WebAssembly core, saved locally as a pending change, and then synced.
import type { IndexEntry, VaultIndex } from "./index";
import type { VaultSession } from "./session";
import type { ItemStore } from "./store";
import type { SyncEngine } from "./sync";

export class ItemNotFoundError extends Error {
  constructor() {
    super("item not found");
    this.name = "ItemNotFoundError";
  }
}

type Deps = {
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

  /** One item in full, without SSH private keys or passphrases. */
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

  /** Changes some fields of an item. Everything else in it, even fields this version does not know, stays. */
  async update(id: string, edit: Record<string, unknown>): Promise<void> {
    const { session, store, index } = this.deps;
    const vault = session.unlocked();
    const saved = await store.change(id, (record) => {
      if (!record || record.deleted) throw new ItemNotFoundError();
      const sealed = JSON.parse(
        vault.encrypt_patch(id, record.item_type, record.ciphertext, record.nonce, JSON.stringify(edit), Math.floor((this.deps.now ?? Date.now)() / 1000)),
      ) as { ciphertext: string; nonce: string };
      return { ...record, ciphertext: sealed.ciphertext, nonce: sealed.nonce, updated_at: this.iso(), dirty: 1 };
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

  private kickSync(): void {
    void this.deps.sync.syncNow().catch(() => {});
  }
}
