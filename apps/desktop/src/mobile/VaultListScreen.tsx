import { useLayoutEffect, useRef } from "react";

import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { filterItems, type ItemView } from "../features/vault/itemFilter";
import type { FolderEntry, ItemIndexEntry } from "../lib/ipc";
import { useNow } from "../lib/useNow";
import { ItemRow } from "./ItemRow";
import { sectionHeading } from "./sections";

type Props = {
  items: ItemIndexEntry[];
  folders: FolderEntry[];
  view: ItemView;
  onQuery: (query: string) => void;
  onOpen: (id: string, name: string) => void;
  /** True while an item is open on top; the list stays mounted so search and scroll are kept. */
  hidden: boolean;
  loaded: boolean;
  error: string | null;
};

/** The vault tab: a search box, the section's name and count, and its items. */
export function VaultListScreen({ items, folders, view, onQuery, onOpen, hidden, loaded, error }: Props) {
  const now = useNow(60_000);
  const scroller = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const shown = filterItems(items, view);
  const searching = view.query.trim().length > 0;
  const inSection = filterItems(items, { ...view, query: "" }).length;

  // A hidden element forgets how far it was scrolled, so keep it for when the list comes back.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    if (hidden) savedScroll.current = element.scrollTop;
    else element.scrollTop = savedScroll.current;
  }, [hidden]);

  return (
    <div className="m-pane" hidden={hidden} ref={scroller}>
      <div className="m-search">
        <Icon name="search" size={20} />
        <input
          type="search"
          aria-label="Search items"
          placeholder="Search"
          value={view.query}
          onChange={(event) => onQuery(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        {searching && (
          <button type="button" className="m-search-clear" aria-label="Clear search" onClick={() => onQuery("")}>
            <Icon name="close" size={18} />
          </button>
        )}
      </div>

      <div className="m-list-head">
        <span className="m-list-heading">
          {sectionHeading(view, folders)} ({shown.length})
        </span>
        <span className="m-list-sort">{searching ? "Search results" : "Sorted by updated"}</span>
      </div>

      {error && (
        <p className="m-note" role="alert">
          {error}
        </p>
      )}

      <div className="m-rows">
        {shown.map((item) => (
          <ItemRow key={item.id} item={item} now={new Date(now)} onOpen={() => onOpen(item.id, item.name)} />
        ))}
      </div>

      {loaded && shown.length === 0 && searching && (
        <div className="m-empty" role="status">
          <p className="m-empty-title">Nothing matches “{view.query.trim()}”</p>
          <p className="muted">Search looks at names, usernames, websites and hostnames.</p>
          <Button size="small" onClick={() => onQuery("")}>
            Show all items
          </Button>
        </div>
      )}
      {loaded && shown.length === 0 && !searching && (
        <div className="m-empty" role="status">
          <p className="m-empty-title">{inSection === 0 && items.length === 0 ? "Your vault is empty" : "Nothing in this section yet"}</p>
          {items.length === 0 && <p className="muted">Items you add on any device appear here once they sync.</p>}
        </div>
      )}
    </div>
  );
}
