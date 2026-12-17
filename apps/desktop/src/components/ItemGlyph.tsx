import type { ItemType } from "../lib/ipc";
import { Icon, type IconName } from "./Icon";

const ITEM_ICONS: Record<ItemType, IconName> = {
  login: "login",
  note: "note",
  card: "card",
  ssh_host: "terminal",
  ssh_key: "key",
};

type Props = {
  type: ItemType;
  size?: "small" | "large";
};

/** The rounded tile that identifies an item type, in the type's own colours. */
export function ItemGlyph({ type, size = "small" }: Props) {
  return (
    <span className={`glyph glyph-${size} glyph-${type}`} aria-hidden="true">
      <Icon name={ITEM_ICONS[type]} size={size === "large" ? 22 : 18} />
    </span>
  );
}
