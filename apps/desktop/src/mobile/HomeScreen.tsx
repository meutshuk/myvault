import { useMemo } from "react";

import { Icon } from "../components/Icon";
import { SecurityStrip } from "../features/security/SecurityStrip";
import { homeItems } from "../features/vault/itemFilter";
import type { ItemIndexEntry } from "../lib/ipc";
import { RowList, type RowHandlers } from "./RowList";
import { useKeptScroll } from "./useKeptScroll";

type Props = RowHandlers & {
  items: ItemIndexEntry[];
  onSecurity: () => void;
  trashCount: number;
  onTrash: () => void;
  /** True while something is open on top. */
  hidden: boolean;
};

/** The first tab: what needs care, what is used most, what changed last, and the way to the trash. */
export function HomeScreen({ items, onSecurity, trashCount, onTrash, hidden, ...rows }: Props) {
  const scroller = useKeptScroll(hidden);
  const { favorites, recent } = useMemo(() => homeItems(items), [items]);
  return (
    <div className="m-pane is-flush" hidden={hidden} ref={scroller}>
      <div className="m-home-top">
        <SecurityStrip onOpen={onSecurity} />
      </div>
      <section aria-labelledby="home-favorites">
        <h2 className="list-heading m-list-title" id="home-favorites">
          Favorites
        </h2>
        <RowList items={favorites} {...rows} />
        {favorites.length === 0 && <p className="muted m-list-note">Star an item to keep it here.</p>}
      </section>
      <section aria-labelledby="home-recent">
        <h2 className="list-heading m-list-title" id="home-recent">
          Recently edited
        </h2>
        <RowList items={recent} {...rows} />
        {recent.length === 0 && <p className="muted m-list-note">Nothing here yet.</p>}
      </section>
      <button type="button" className="card m-strip" onClick={onTrash} aria-label={`Trash, ${trashCount}`}>
        <Icon name="trash" size={22} />
        <span className="m-strip-label">Trash</span>
        <span className="muted">{trashCount}</span>
        <Icon name="chevronRight" size={20} />
      </button>
    </div>
  );
}
