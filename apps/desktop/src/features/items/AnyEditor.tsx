import { api, type FolderEntry, type ItemIndexEntry, type ItemPayload, type ItemType } from "../../lib/ipc";
import { HostForm } from "../ssh/HostForm";
import { KeyForm } from "../ssh/KeyForm";
import { CardForm } from "./CardForm";
import { ItemEditor } from "./ItemEditor";

/** What an editor is working on: a new item of a kind, or an existing one's fields. */
export type EditTarget = { type: ItemType; id: string | null; item: ItemPayload | null };

type Props = {
  target: EditTarget;
  items: ItemIndexEntry[];
  folders: FolderEntry[];
  /** The item is stored; `added` holds the name of a new one. */
  onSaved: (id: string, added: string | null) => Promise<void>;
  onCancel: () => void;
};

/** The editor for any kind of item. It saves the item itself. */
export function AnyEditor({ target: { type, id, item }, items, folders, onSaved, onCancel }: Props) {
  async function save(savedId: string | null, payload: ItemPayload) {
    await onSaved(await api.itemSave(savedId, payload), savedId === null ? payload.name : null);
  }

  const shared = { id, folders, onSave: save, onCancel };
  switch (type) {
    case "card":
      return <CardForm {...shared} item={item?.type === "card" ? item : null} />;
    case "ssh_key":
      return <KeyForm {...shared} item={item?.type === "ssh_key" ? item : null} onCreated={onSaved} />;
    case "ssh_host":
      return <HostForm {...shared} item={item?.type === "ssh_host" ? item : null} items={items} />;
    default:
      return <ItemEditor {...shared} item={item} initialType={type} />;
  }
}
