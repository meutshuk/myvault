import { ItemDetail } from "../features/items/ItemDetail";
import type { FolderEntry, ItemIndexEntry } from "../lib/ipc";
import "../features/items/items.css";

type Props = {
  id: string;
  items: ItemIndexEntry[];
  folders: FolderEntry[];
  copyClearSecs: number;
  revision: number;
  onChanged: () => void;
  onDeleted: () => void;
};

/**
 * One item, read-only. Editing arrives in task 7.5 and connecting to a host in Phase 8, so
 * neither button is offered yet.
 */
export function ItemScreen({ id, items, folders, copyClearSecs, revision, onChanged, onDeleted }: Props) {
  return (
    <div className="m-pane m-detail">
      <ItemDetail
        key={id}
        id={id}
        items={items}
        folders={folders}
        copyClearSecs={copyClearSecs}
        refreshKey={revision}
        onChanged={onChanged}
        onDeleted={onDeleted}
      />
    </div>
  );
}
