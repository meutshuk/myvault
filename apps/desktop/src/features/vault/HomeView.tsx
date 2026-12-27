import { useMemo } from "react";

import { Button } from "../../components/Button";
import { formatAgo } from "../../lib/format";
import type { ItemIndexEntry } from "../../lib/ipc";
import { useNow } from "../../lib/useNow";
import { ItemRow } from "../items/ItemRow";
import { rowActions } from "../items/rowActions";
import type { CopyItemField } from "../items/useCopyField";
import { SecurityStrip } from "../security/SecurityStrip";
import { homeItems } from "./itemFilter";

type Props = {
  items: ItemIndexEntry[];
  onOpen: (id: string) => void;
  onCopy: CopyItemField;
  onConnect: (id: string) => void;
  onAllItems: () => void;
  onSecurity: () => void;
};

/** The first screen after unlocking: what needs care, what is used most, and what changed last. */
export function HomeView({ items, onOpen, onCopy, onConnect, onAllItems, onSecurity }: Props) {
  const now = useNow(60_000);
  const { favorites, recent } = useMemo(() => homeItems(items), [items]);
  const rows = (list: ItemIndexEntry[]) =>
    list.map((item) => (
      <ItemRow
        key={item.id}
        item={item}
        time={formatAgo(item.updated_at, new Date(now))}
        actions={rowActions(item, { copy: onCopy, connect: onConnect })}
        onOpen={onOpen}
      />
    ));
  return (
    <div className="wide-pane">
      <h1 className="page-title">Home</h1>
      <SecurityStrip onOpen={onSecurity} />
      <div className="home-panels">
        <section className="card panel" aria-labelledby="home-favorites">
          <header className="panel-head">
            <h2 className="list-heading" id="home-favorites">
              Favorites
            </h2>
          </header>
          {rows(favorites)}
          {favorites.length === 0 && (
            <div className="panel-empty">
              <p className="muted">Star an item to keep it here.</p>
            </div>
          )}
        </section>
        <section className="card panel" aria-labelledby="home-recent">
          <header className="panel-head">
            <h2 className="list-heading" id="home-recent">
              Recently edited
            </h2>
            <Button variant="quiet" size="small" onClick={onAllItems}>
              All items
            </Button>
          </header>
          {rows(recent)}
          {recent.length === 0 && (
            <div className="panel-empty">
              <p className="muted">Nothing here yet.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
