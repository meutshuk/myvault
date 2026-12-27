import { ItemRow } from "../features/items/ItemRow";
import { rowActions } from "../features/items/rowActions";
import type { CopyItemField } from "../features/items/useCopyField";
import type { ItemIndexEntry } from "../lib/ipc";

/** What can be done with an item from any list. */
export type RowHandlers = {
  onOpen: (id: string) => void;
  onCopy: CopyItemField;
  onConnect: (id: string) => void;
};

/** Items from edge to edge. A narrow row has room for its most useful button only. */
export function RowList({ items, onOpen, onCopy, onConnect }: RowHandlers & { items: ItemIndexEntry[] }) {
  return (
    <div className="m-list">
      {items.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          actions={rowActions(item, { copy: onCopy, connect: onConnect }, true)}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
