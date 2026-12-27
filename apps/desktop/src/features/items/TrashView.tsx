import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { ItemGlyph } from "../../components/ItemGlyph";
import type { TrashEntry } from "../../lib/ipc";
import { itemSubtitle } from "../../lib/kinds";
import "./trash.css";

type Props = {
  entries: TrashEntry[];
  /** The phone names the screen in its bar instead, and empties the trash from below the list. */
  showTitle?: boolean;
  onRestore: (entry: TrashEntry) => void;
  onDeleteForever: (entry: TrashEntry) => void;
  onEmpty: (entries: TrashEntry[]) => void;
};

function daysLeft(days: number): string {
  return days === 1 ? "1 day left" : `${days} days left`;
}

/** Deleted items, soonest to go first, each with a way back. */
export function TrashView({ entries, showTitle = true, onRestore, onDeleteForever, onEmpty }: Props) {
  const soonestFirst = [...entries].sort((a, b) => a.days_left - b.days_left || a.trashed_at - b.trashed_at);
  const full = entries.length > 0;
  const emptyTrash = <Button onClick={() => onEmpty(entries)}>Empty trash</Button>;
  return (
    <div className="wide-pane trash">
      {(showTitle || full) && (
        <header className="trash-head">
          <div>
            {showTitle && <h1 className="page-title">Trash</h1>}
            {full && <p className="muted">Items stay here for 30 days, then they are deleted for good.</p>}
          </div>
          {showTitle && full && emptyTrash}
        </header>
      )}
      {full ? (
        <ul className="card trash-list">
          {soonestFirst.map((entry) => (
            <li key={entry.id} className="trash-row">
              <ItemGlyph type={entry.item_type} icon={entry.icon} />
              <span className="trash-text">
                <b>{entry.name}</b>
                <span className="trash-sub">{itemSubtitle(entry)}</span>
              </span>
              <span className="trash-left">{daysLeft(entry.days_left)}</span>
              <span className="trash-acts">
                <Button variant="quiet" size="small" aria-label={`Delete ${entry.name} forever`} onClick={() => onDeleteForever(entry)}>
                  Delete forever
                </Button>
                <Button size="small" aria-label={`Restore ${entry.name}`} onClick={() => onRestore(entry)}>
                  Restore
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="card panel-empty">
          <Icon name="trash" size={32} />
          <h2 className="list-heading">The trash is empty</h2>
          <p className="muted">Deleted items stay here for 30 days, so you can bring them back.</p>
        </div>
      )}
      {!showTitle && full && emptyTrash}
    </div>
  );
}
