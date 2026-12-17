import { useState } from "react";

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
  /** A small picture of the site (a PNG data URL) saved with a login. Shown in place of the type icon. */
  icon?: string | null;
};

/** The rounded tile that identifies an item: the site's own picture if it has one, else its type's icon. */
export function ItemGlyph({ type, size = "small", icon }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  const px = size === "large" ? 22 : 18;
  const picture = icon && failed !== icon ? icon : null;
  return (
    <span className={`glyph glyph-${size} glyph-${type}${picture ? " glyph-has-image" : ""}`} aria-hidden="true">
      {picture ? (
        <img src={picture} alt="" width={px + 6} height={px + 6} draggable={false} onError={() => setFailed(picture)} />
      ) : (
        <Icon name={ITEM_ICONS[type]} size={px} />
      )}
    </span>
  );
}
