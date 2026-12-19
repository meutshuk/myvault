import { CardForm } from "../features/items/CardForm";
import { ItemEditor } from "../features/items/ItemEditor";
import { HostForm } from "../features/ssh/HostForm";
import { KeyForm } from "../features/ssh/KeyForm";
import type { FolderEntry, ItemIndexEntry, ItemPayload, ItemType } from "../lib/ipc";
import "../features/items/editor.css";

/** What the editor is working on: a new item of a kind, or an existing one's decrypted fields. */
export type EditTarget = { kind: ItemType; id: string | null; item: ItemPayload | null };

type Props = {
  target: EditTarget;
  items: ItemIndexEntry[];
  folders: FolderEntry[];
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  /** A key made inside the editor is already saved; only the screen has to move on. */
  onCreated: (id: string) => void;
  onCancel: () => void;
};

/**
 * The desktop editors, one per kind, shown full screen. They already lay out in one column,
 * so the phone only adds the frame around them.
 */
export function EditorScreen({ target, items, folders, onSave, onCreated, onCancel }: Props) {
  const { kind, id, item } = target;
  return (
    <div className="m-pane m-embed">
      {kind === "card" ? (
        <CardForm id={id} item={item?.type === "card" ? item : null} folders={folders} onSave={onSave} onCancel={onCancel} />
      ) : kind === "ssh_key" ? (
        <KeyForm
          id={id}
          item={item?.type === "ssh_key" ? item : null}
          folders={folders}
          onCreated={onCreated}
          onSave={onSave}
          onCancel={onCancel}
        />
      ) : kind === "ssh_host" ? (
        <HostForm
          id={id}
          item={item?.type === "ssh_host" ? item : null}
          items={items}
          folders={folders}
          onSave={onSave}
          onCancel={onCancel}
        />
      ) : (
        <ItemEditor
          id={id}
          item={item}
          initialType={kind === "note" ? "note" : "login"}
          folders={folders}
          onSave={onSave}
          onCancel={onCancel}
        />
      )}
    </div>
  );
}
