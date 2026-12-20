import { Icon } from "../../components/Icon";
import { ItemGlyph } from "../../components/ItemGlyph";
import { Button } from "../../components/Button";
import { formatAgo } from "../../lib/format";
import type { ItemIndexEntry } from "../../lib/ipc";
import { useNow } from "../../lib/useNow";
import "./items.css";

type Props = {
  items: ItemIndexEntry[];
  selectedId: string | null;
  /** The section name shown above the list, such as "All items". */
  heading: string;
  query: string;
  onClearQuery: () => void;
  onSelect: (id: string) => void;
  /** Items in the current section before searching, to tell "empty" from "no match". */
  totalCount?: number;
};

const FALLBACK_SUBTITLE: Record<ItemIndexEntry["item_type"], string> = {
  login: "Login",
  note: "Encrypted note",
  card: "Credit card",
  ssh_key: "SSH key",
  ssh_host: "SSH host",
};

export function ItemList({
  items,
  selectedId,
  heading,
  query,
  onClearQuery,
  onSelect,
  totalCount = items.length,
}: Props) {
  const now = useNow(60_000);
  const searching = query.trim().length > 0;

  return (
    <section className="list" aria-label="Items">
      <div className="list-head">
        <span className="list-heading">
          {heading} ({items.length})
        </span>
        <span className="list-sort">{searching ? "Search results" : "Sorted by updated"}</span>
      </div>

      <div className="list-rows">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="row"
            aria-current={item.id === selectedId}
            onClick={() => onSelect(item.id)}
          >
            <ItemGlyph type={item.item_type} icon={item.icon} />
            <span className="row-text">
              <span className="row-top">
                <span className="row-name">{item.name}</span>
                {item.favorite && (
                  <span className="row-star" role="img" aria-label="Favorite">
                    <Icon name="starFill" size={14} />
                  </span>
                )}
                <span className="row-time">{formatAgo(item.updated_at, new Date(now))}</span>
              </span>
              <span className="row-sub mono">{item.subtitle ?? item.username ?? FALLBACK_SUBTITLE[item.item_type]}</span>
            </span>
          </button>
        ))}

        {items.length === 0 && searching && (
          <div className="list-empty" role="status">
            <p className="list-empty-title">Nothing matches “{query.trim()}”</p>
            <p className="hint">Search looks at names, usernames, websites and hostnames.</p>
            <Button size="small" onClick={onClearQuery}>
              Clear search
            </Button>
          </div>
        )}
        {items.length === 0 && !searching && totalCount === 0 && (
          <div className="list-empty" role="status">
            <p className="hint">Nothing in this section yet.</p>
          </div>
        )}
      </div>
    </section>
  );
}
