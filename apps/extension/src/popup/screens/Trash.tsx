import { Button, Icon, ItemGlyph } from "../../ui";
import type { TrashEntry } from "../ipc";
import { typeIcon } from "../items";

type Props = {
  entries: TrashEntry[];
  onRestore: (entry: TrashEntry) => void;
  onDeleteForever: (entry: TrashEntry) => void;
  onEmpty: (count: number) => void;
};

/** Deleted items, soonest to go first, each with a way back. */
export function Trash({ entries, onRestore, onDeleteForever, onEmpty }: Props) {
  if (entries.length === 0) {
    return (
      <div className="mv-card mv-empty">
        <Icon name="trash" size={32} />
        <h2>The trash is empty</h2>
        <p>Deleted items stay here for 30 days, so you can bring them back.</p>
      </div>
    );
  }
  const soonestFirst = [...entries].sort((a, b) => a.days_left - b.days_left || (a.trashed_at ?? 0) - (b.trashed_at ?? 0));
  return (
    <>
      <p className="mv-sub">Items stay here for 30 days, then they are deleted for good.</p>
      <ul className="mv-card mv-trash">
        {soonestFirst.map((entry) => (
          <li key={entry.id}>
            <ItemGlyph type={entry.item_type} icon={typeIcon(entry)} image={entry.icon} />
            <span className="mv-row-text">
              <span className="mv-row-title">{entry.name}</span>
              <span className="mv-row-sub">{entry.days_left === 1 ? "1 day left" : `${entry.days_left} days left`}</span>
              <span className="mv-trash-acts">
                <Button compact variant="secondary" aria-label={`Restore ${entry.name}`} onClick={() => onRestore(entry)}>
                  Restore
                </Button>
                <Button compact variant="ghost" aria-label={`Delete ${entry.name} forever`} onClick={() => onDeleteForever(entry)}>
                  Delete forever
                </Button>
              </span>
            </span>
          </li>
        ))}
      </ul>
      <Button variant="secondary" onClick={() => onEmpty(entries.length)}>
        Empty trash
      </Button>
    </>
  );
}
