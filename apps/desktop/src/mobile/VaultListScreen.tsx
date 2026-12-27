import { Icon } from "../components/Icon";
import { IconButton } from "../components/Button";
import { EmptyList } from "../features/items/ItemList";
import { countItems, filterItems, SECTIONS, viewHeading, type ItemView, type SortOrder } from "../features/vault/itemFilter";
import { SortMenu } from "../features/vault/SortMenu";
import type { FolderEntry, ItemIndexEntry } from "../lib/ipc";
import { RowList, type RowHandlers } from "./RowList";
import { useKeptScroll } from "./useKeptScroll";

type Props = RowHandlers & {
  items: ItemIndexEntry[];
  folders: FolderEntry[];
  view: ItemView;
  onView: (view: ItemView) => void;
  sort: SortOrder;
  onSort: (order: SortOrder) => void;
  /** True while an item is open on top; the list stays mounted so search and scroll are kept. */
  hidden: boolean;
};

/** The vault tab: a search box, chips for what to show, and the items. */
export function VaultListScreen({ items, folders, view, onView, sort, onSort, hidden, ...rows }: Props) {
  const scroller = useKeptScroll(hidden);
  const shown = filterItems(items, view, sort);
  const counts = countItems(items);
  // Kinds the vault has none of only take up room, unless one is what is being shown.
  const sections = SECTIONS.filter(({ key }) => key === "all" || counts[key] > 0 || key === view.filter);

  function search(query: string) {
    onView({ ...view, query });
  }

  return (
    <div className="m-pane is-flush" hidden={hidden} ref={scroller}>
      <div className="m-search">
        <Icon name="search" size={20} />
        <input
          type="search"
          aria-label="Search items"
          placeholder="Search"
          value={view.query}
          onChange={(event) => search(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
        />
        {view.query && <IconButton icon="close" label="Clear the search box" onClick={() => search("")} />}
      </div>

      <div className="m-chips" role="group" aria-label="Show">
        {sections.map(({ key, label }) => (
          <Chip
            key={key}
            label={label}
            chosen={view.folderId === null && view.filter === key}
            onChoose={() => onView({ ...view, filter: key, folderId: null })}
          />
        ))}
        {folders.map((folder) => (
          <Chip
            key={folder.id}
            label={folder.name}
            chosen={view.folderId === folder.id}
            onChoose={() => onView({ ...view, filter: "all", folderId: folder.id })}
          />
        ))}
      </div>

      <div className="m-list-head">
        <h2 className="list-heading">
          {viewHeading(view, folders)} <span className="muted">{shown.length}</span>
        </h2>
        <SortMenu order={sort} onChange={onSort} />
      </div>
      <RowList items={shown} {...rows} />
      {shown.length === 0 && <EmptyList query={view.query} onClearQuery={() => search("")} />}
    </div>
  );
}

function Chip({ label, chosen, onChoose }: { label: string; chosen: boolean; onChoose: () => void }) {
  return (
    <button
      type="button"
      className="m-chip"
      aria-pressed={chosen}
      onClick={onChoose}
      // A chip that is cut off by the edge slides into view, also when it is reached with Tab.
      onFocus={(event) => event.currentTarget.scrollIntoView?.({ block: "nearest", inline: "nearest" })}
    >
      {label}
    </button>
  );
}
