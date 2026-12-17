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
};

export type IndexEntry = ListEntry & { id: string; updated_at: string };

type VaultCore = ReturnType<Core["Session"]["from_key"]>;

export class VaultIndex {
  private entries = new Map<string, IndexEntry>();
  /** Items that could not be decrypted (damaged or from a different key). Never shown. */
  skipped = 0;

  clear(): void {
    this.entries.clear();
    this.skipped = 0;
  }

  rebuild(records: ItemRecord[], vault: VaultCore): void {
    this.clear();
    for (const record of records) this.apply(record, vault);
  }

  /** Adds, replaces or removes one item to match its record. */
  apply(record: ItemRecord, vault: VaultCore): void {
    if (record.deleted) {
      this.entries.delete(record.id);
      return;
    }
    try {
      const entry = JSON.parse(
        vault.list_entry(record.id, record.item_type, record.ciphertext, record.nonce),
      ) as ListEntry;
      this.entries.set(record.id, { ...entry, id: record.id, updated_at: record.updated_at });
    } catch {
      this.entries.delete(record.id);
      this.skipped += 1;
    }
  }

  remove(id: string): void {
    this.entries.delete(id);
  }

  get(id: string): IndexEntry | undefined {
    return this.entries.get(id);
  }

  list(): IndexEntry[] {
    return [...this.entries.values()];
  }
}
