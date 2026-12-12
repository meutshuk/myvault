import { useEffect, useRef } from "react";

import { ItemGlyph } from "../../components/ItemGlyph";
import { Icon } from "../../components/Icon";
import type { ItemIndexEntry } from "../../lib/ipc";
import { hasCommandKey, shortcutLabel } from "../../lib/platform";
import "./items.css";

type Props = {
  items: ItemIndexEntry[];
  selectedId: string | null;
  query: string;
  onQuery: (query: string) => void;
  onSelect: (id: string) => void;
  onNewItem?: () => void;
  /** Items in the current section before searching, to tell "empty" from "no match". */
  totalCount?: number;
};

export function ItemList({
  items,
  selectedId,
  query,
  onQuery,
  onSelect,
  onNewItem,
  totalCount = items.length,
}: Props) {
  const searchRef = useRef<HTMLInputElement>(null);
  const searching = query.trim().length > 0;

  // Cmd/Ctrl+K and Cmd/Ctrl+F jump to search from anywhere in the vault.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      if (hasCommandKey(event) && !event.altKey && (key === "k" || key === "f")) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const caption = searching
    ? `${items.length} ${items.length === 1 ? "result" : "results"}`
    : `${items.length} ${items.length === 1 ? "item" : "items"}, A to Z`;

  return (
    <section className="list" aria-label="Items">
      <div className="list-head">
        <div className="search">
          <Icon name="search" />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search the vault"
            placeholder="Search the vault"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                onQuery("");
              }
            }}
          />
          <kbd aria-hidden="true">{shortcutLabel("K")}</kbd>
        </div>
        {onNewItem && (
          <button type="button" className="btn btn-primary btn-icon" aria-label="New item" onClick={onNewItem}>
            <Icon name="plus" strokeWidth={2.2} />
          </button>
        )}
      </div>
      {items.length > 0 && <p className="list-caption">{caption}</p>}

      <div className="list-rows">
        {items.map((item) => {
          const sub = item.subtitle ?? item.username;
          return (
            <button
              key={item.id}
              type="button"
              className="row"
              aria-current={item.id === selectedId}
              onClick={() => onSelect(item.id)}
            >
              <ItemGlyph type={item.item_type} name={item.name} />
              <span className="row-text">
                <span className="row-name">{item.name}</span>
                {sub && (
                  <span className={`row-sub${item.item_type === "ssh_host" ? " mono" : ""}`}>{sub}</span>
                )}
              </span>
            </button>
          );
        })}

        {items.length === 0 && searching && (
          <div className="list-empty" role="status">
            <p className="list-empty-title">Nothing matches “{query.trim()}”</p>
            <p className="hint">Search looks at names, usernames, websites and hostnames.</p>
            <button type="button" className="btn" onClick={() => onQuery("")}>
              Clear search
            </button>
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
