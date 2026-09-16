import type { ItemIndexEntry } from "../../lib/ipc";

type Props = {
  items: ItemIndexEntry[];
  selectedId: string | null;
  query: string;
  onQuery: (query: string) => void;
  onSelect: (id: string) => void;
};

export function ItemList({ items, selectedId, query, onQuery, onSelect }: Props) {
  return (
    <section className="list" aria-label="Items">
      <div className="list-head">
        <input
          className="input"
          type="search"
          placeholder="Search"
          aria-label="Search items"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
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
            <span className="row-name">{item.name}</span>
            {item.username && <span className="row-sub">{item.username}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}
