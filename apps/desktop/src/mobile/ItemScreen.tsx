import { ItemDetail } from "../features/items/ItemDetail";
import type { FolderEntry, ItemIndexEntry, ItemPayload } from "../lib/ipc";
import "../features/items/items.css";

type Props = {
  id: string;
  items: ItemIndexEntry[];
  folders: FolderEntry[];
  copyClearSecs: number;
  revision: number;
  onEdit: (payload: ItemPayload) => void;
  onChanged: () => void;
  onDeleted: () => void;
};

/**
 * One item with its Edit button. Connecting to a host arrives with the terminal in Phase 8,
 * so that button is not offered yet.
 */
export function ItemScreen({ id, items, folders, copyClearSecs, revision, onEdit, onChanged, onDeleted }: Props) {
  return (
    <div className="m-pane m-embed">
      <ItemDetail
        key={id}
        id={id}
        items={items}
        folders={folders}
        copyClearSecs={copyClearSecs}
        refreshKey={revision}
        onEdit={onEdit}
        onChanged={onChanged}
        onDeleted={onDeleted}
      />
    </div>
  );
}
