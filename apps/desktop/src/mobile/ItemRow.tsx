import { Icon } from "../components/Icon";
import { ItemGlyph } from "../components/ItemGlyph";
import { formatAgo } from "../lib/format";
import type { ItemIndexEntry } from "../lib/ipc";
import "../features/items/items.css";

const FALLBACK_SUBTITLE: Record<ItemIndexEntry["item_type"], string> = {
  login: "Login",
  note: "Secure note",
  card: "Credit card",
  ssh_key: "SSH key",
  ssh_host: "SSH host",
};

type Props = { item: ItemIndexEntry; now: Date; onOpen: () => void };

/** One line of the phone list: glyph, name, a star if favourite, what it is, and when it changed. */
export function ItemRow({ item, now, onOpen }: Props) {
  return (
    <button type="button" className="m-row" onClick={onOpen}>
      <ItemGlyph type={item.item_type} icon={item.icon} />
      <span className="m-row-text">
        <span className="m-row-top">
          <span className="m-row-name">{item.name}</span>
          {item.favorite && (
            <span className="m-row-star" role="img" aria-label="Favorite">
              <Icon name="starFill" size={14} />
            </span>
          )}
        </span>
        <span className="m-row-sub mono">
          {item.subtitle ?? item.username ?? FALLBACK_SUBTITLE[item.item_type]}
          <span className="m-row-time"> · {formatAgo(item.updated_at, now)}</span>
        </span>
      </span>
      <Icon name="chevronRight" size={20} />
    </button>
  );
}
