import { Button } from "../../components/Button";
import { formatAgo } from "../../lib/format";
import type { ItemIndexEntry } from "../../lib/ipc";
import { useNow } from "../../lib/useNow";
import type { SortOrder } from "../vault/itemFilter";
import { SortMenu } from "../vault/SortMenu";
import { ItemRow } from "./ItemRow";
import { rowActions } from "./rowActions";
import type { CopyItemField } from "./useCopyField";
import "./items.css";

type Props = {
  items: ItemIndexEntry[];
  selectedId: string | null;
  /** The section name shown above the list, such as "All items". */
  heading: string;
  query: string;
  onClearQuery: () => void;
  sort: SortOrder;
  onSort: (order: SortOrder) => void;
  onSelect: (id: string) => void;
  onCopy: CopyItemField;
  onConnect: (id: string) => void;
};

export function ItemList({ items, selectedId, heading, query, onClearQuery, sort, onSort, onSelect, onCopy, onConnect }: Props) {
  const now = useNow(60_000);
  return (
    <section className="list" aria-label="Items">
      <div className="list-head">
        <h1 className="list-heading">
          {heading} <span className="muted">{items.length}</span>
        </h1>
        <SortMenu order={sort} onChange={onSort} />
      </div>
      <div className="list-rows">
        {items.map((item) => (
          <ItemRow
            key={item.id}
            item={item}
            current={item.id === selectedId}
            time={formatAgo(item.updated_at, new Date(now))}
            actions={rowActions(item, { copy: onCopy, connect: onConnect })}
            onOpen={onSelect}
          />
        ))}
        {items.length === 0 && <EmptyList query={query} onClearQuery={onClearQuery} />}
      </div>
    </section>
  );
}

/** What a list with no rows says: the search found nothing, or there is nothing here. */
export function EmptyList({ query, onClearQuery }: { query: string; onClearQuery: () => void }) {
  const searched = query.trim();
  return (
    <div className="list-empty" role="status">
      {searched ? (
        <>
          <h2 className="list-heading">Nothing matches “{searched}”</h2>
          <p className="muted">Search looks at names, usernames, websites and hosts.</p>
          <Button size="small" onClick={onClearQuery}>
            Clear search
          </Button>
        </>
      ) : (
        <p className="muted">Nothing here yet.</p>
      )}
    </div>
  );
}
