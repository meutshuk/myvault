// The local mirror of the server's items, in IndexedDB. It holds ciphertext only, the same
// bytes the server holds, plus bookkeeping: whether an edit has not been pushed yet.
import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export type ItemRecord = {
  id: string;
  item_type: string;
  ciphertext: string;
  nonce: string;
  /** The server's version this copy is based on. 0 for an item never pushed. */
  version: number;
  deleted: boolean;
  updated_at: string;
  /** 1 when this device has a change the server does not have yet. (IndexedDB cannot index booleans.) */
  dirty: 0 | 1;
};

interface Schema extends DBSchema {
  items: { key: string; value: ItemRecord; indexes: { dirty: number } };
  meta: { key: string; value: string };
}

const CURSOR = "cursor";

export class ItemStore {
  private db: Promise<IDBPDatabase<Schema>> | null = null;

  constructor(private readonly name = "myvault") {}

  private open(): Promise<IDBPDatabase<Schema>> {
    this.db ??= openDB<Schema>(this.name, 1, {
      upgrade(db) {
        db.createObjectStore("items", { keyPath: "id" }).createIndex("dirty", "dirty");
        db.createObjectStore("meta");
      },
    });
    return this.db;
  }

  async all(): Promise<ItemRecord[]> {
    return (await this.open()).getAll("items");
  }

  async get(id: string): Promise<ItemRecord | undefined> {
    return (await this.open()).get("items", id);
  }

  async put(record: ItemRecord): Promise<void> {
    await (await this.open()).put("items", record);
  }

  /**
   * Reads one item and writes what `next` makes of it, with nothing else in between: a sync and
   * an edit can run at the same time. `next` returns `null` to forget the item, and
   * `undefined` to leave it as it is.
   */
  async change(id: string, next: (current: ItemRecord | undefined) => ItemRecord | null | undefined): Promise<ItemRecord | null | undefined> {
    const transaction = (await this.open()).transaction("items", "readwrite");
    try {
      const changed = next(await transaction.store.get(id));
      if (changed) await transaction.store.put(changed);
      if (changed === null) await transaction.store.delete(id);
      await transaction.done;
      return changed;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // It had ended already.
      }
      await transaction.done.catch(() => {});
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await (await this.open()).delete("items", id);
  }

  async dirty(): Promise<ItemRecord[]> {
    return (await this.open()).getAllFromIndex("items", "dirty", 1);
  }

  async cursor(): Promise<string | null> {
    return (await (await this.open()).get("meta", CURSOR)) ?? null;
  }

  async setCursor(cursor: string): Promise<void> {
    await (await this.open()).put("meta", cursor, CURSOR);
  }

  /** Removes everything: used when the account leaves this browser. */
  async clear(): Promise<void> {
    const db = await this.open();
    await db.clear("items");
    await db.clear("meta");
  }
}
