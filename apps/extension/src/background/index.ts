// A decrypted list of the vault for the popup and for matching pages: names, usernames,
// URLs and the last four card digits. No passwords, notes, codes or keys, because the
// WebAssembly core's `list_entry` never returns them. It lives in memory only and is
// dropped on lock.
import type { Core } from "./core";
import type { ItemRecord } from "./store";

export type ListEntry = {
  item_type: string;
  name: string;
  subtitle: string | null;
  username: string | null;
  urls: string[];
  favorite: boolean;
  folder_id: string | null;
  has_totp: boolean;
  expiry: string | null;
  /** A small picture of the site (a PNG data URL), when the login was saved with one. */
  icon?: string | null;
  /** When it went to the trash (Unix seconds). Only `VaultIndex.trash` has entries with one. */
  trashed_at?: number | null;
};

export type IndexEntry = ListEntry & { id: string; updated_at: string };

type VaultCore = ReturnType<Core["Session"]["from_key"]>;

export class VaultIndex {
  private entries = new Map<string, IndexEntry>();
  /** Kept apart, so nothing that lists, matches or fills can offer an item of the trash. */
  private trashed = new Map<string, IndexEntry>();
  /** Items that could not be decrypted (damaged or from a different key). Never shown. */
  skipped = 0;

  clear(): void {
    this.entries.clear();
    this.trashed.clear();
    this.skipped = 0;
  }

  rebuild(records: ItemRecord[], vault: VaultCore): void {
    this.clear();
    for (const record of records) this.apply(record, vault);
  }

  /** Adds, replaces or removes one item to match its record. */
  apply(record: ItemRecord, vault: VaultCore): void {
    this.remove(record.id);
    if (record.deleted) return;
    try {
      const entry = JSON.parse(
        vault.list_entry(record.id, record.item_type, record.ciphertext, record.nonce),
      ) as ListEntry;
      const list = entry.trashed_at == null ? this.entries : this.trashed;
      list.set(record.id, { ...entry, id: record.id, updated_at: record.updated_at });
    } catch {
      this.skipped += 1;
    }
  }

  remove(id: string): void {
    this.entries.delete(id);
    this.trashed.delete(id);
  }

  /** An item in use. One in the trash counts as not there. */
  get(id: string): IndexEntry | undefined {
    return this.entries.get(id);
  }

  list(): IndexEntry[] {
    return [...this.entries.values()];
  }

  trash(): IndexEntry[] {
    return [...this.trashed.values()];
  }
}
