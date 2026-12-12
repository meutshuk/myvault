import type { ItemType } from "../lib/ipc";
import { Icon, type IconName } from "./Icon";

const ICONS: Record<Exclude<ItemType, "login">, IconName> = {
  note: "note",
  ssh_host: "server",
  ssh_key: "key",
};

type Props = {
  type: ItemType;
  name: string;
  size?: "small" | "large";
};

/** The square tile that identifies an item: a monogram for logins, an icon otherwise. */
export function ItemGlyph({ type, name, size = "small" }: Props) {
  return (
    <span className={`glyph glyph-${size}`} aria-hidden="true">
      {type === "login" ? (
        (name.trim().charAt(0) || "?").toUpperCase()
      ) : (
        <Icon name={ICONS[type]} size={size === "large" ? 22 : 16} strokeWidth={size === "large" ? 1.6 : 1.8} />
      )}
    </span>
  );
}
