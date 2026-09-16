import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type ItemType = "login" | "note";

export type LoginItem = {
  type: "login";
  schema_version?: number;
  name: string;
  username: string;
  password: string;
  urls: string[];
  notes: string;
};

export type NoteItem = {
  type: "note";
  schema_version?: number;
  name: string;
  content: string;
};

export type ItemPayload = LoginItem | NoteItem;

export type ItemIndexEntry = {
  id: string;
  item_type: ItemType;
  name: string;
  username: string | null;
  updated_at: string;
};

export type VaultStatus = {
  exists: boolean;
  unlocked: boolean;
};

export type Settings = {
  auto_lock_secs: number;
  clipboard_clear_secs: number;
};

export type PasswordOptions = {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  digits: boolean;
  symbols: boolean;
};

export function toMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

export const api = {
  vaultStatus: () => invoke<VaultStatus>("vault_status"),
  vaultCreate: (password: string) => invoke<void>("vault_create", { password }),
  vaultUnlock: (password: string) => invoke<void>("vault_unlock", { password }),
  vaultLock: () => invoke<void>("vault_lock"),

  itemList: () => invoke<ItemIndexEntry[]>("item_list"),
  itemGet: (id: string) => invoke<ItemPayload>("item_get", { id }),
  itemSave: (id: string | null, payload: ItemPayload) =>
    invoke<string>("item_save", { id, payload }),
  itemDelete: (id: string) => invoke<void>("item_delete", { id }),
  itemCopyField: (id: string, field: string) =>
    invoke<void>("item_copy_field", { id, field }),

  generatePassword: (options: PasswordOptions) =>
    invoke<string>("generator_generate", { options }),

  settingsGet: () => invoke<Settings>("settings_get"),
  settingsSet: (settings: Settings) => invoke<void>("settings_set", { settings }),
};

export function onVaultLocked(handler: () => void): Promise<UnlistenFn> {
  return listen("vault-locked", () => handler());
}
