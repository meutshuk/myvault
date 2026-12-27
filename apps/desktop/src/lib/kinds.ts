import type { IconName } from "../components/Icon";
import type { ItemIndexEntry, ItemType } from "./ipc";

/** What each kind of item is called and which icon stands for it, everywhere in the app. */
export const KINDS: Record<ItemType, { one: string; many: string; inText: string; icon: IconName }> = {
  login: { one: "Login", many: "Logins", inText: "login", icon: "login" },
  card: { one: "Credit card", many: "Credit cards", inText: "credit card", icon: "card" },
  ssh_key: { one: "SSH key", many: "SSH keys", inText: "SSH key", icon: "key" },
  ssh_host: { one: "SSH host", many: "SSH hosts", inText: "SSH host", icon: "terminal" },
  note: { one: "Secure note", many: "Secure notes", inText: "secure note", icon: "note" },
};

/** In the order they are listed. */
export const KIND_ORDER: ItemType[] = ["login", "card", "ssh_key", "ssh_host", "note"];

/** One line under an item's name: the username, host, card digits, or what kind it is. */
export function itemSubtitle(item: ItemIndexEntry): string {
  return item.subtitle || item.username || item.urls?.[0] || KINDS[item.item_type].one;
}
