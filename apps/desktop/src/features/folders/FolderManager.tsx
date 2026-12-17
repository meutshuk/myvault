import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { Dialog } from "../../components/Dialog";
import { Icon } from "../../components/Icon";
import { toMessage, type FolderEntry } from "../../lib/ipc";
import "./folders.css";

type Props = {
  folders: FolderEntry[];
  /** How many items are in each folder, by folder id. */
  counts: Record<string, number>;
  onRename: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
};

type Action = { id: string; mode: "rename" | "delete" } | null;

function itemsLabel(count: number): string {
  return count === 1 ? "1 item" : `${count} items`;
}

/** Rename or delete folders. Deleting asks first and says where the items go. */
export function FolderManager({ folders, counts, onRename, onDelete, onClose }: Props) {
  const [action, setAction] = useState<Action>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef<HTMLButtonElement>(null);

  function startRename(folder: FolderEntry) {
    setAction({ id: folder.id, mode: "rename" });
    setDraft(folder.name);
    setError(null);
  }

  function startDelete(folder: FolderEntry) {
    setAction({ id: folder.id, mode: "delete" });
    setError(null);
  }

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
      setAction(null);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function submitRename(event: FormEvent, folder: FolderEntry) {
    event.preventDefault();
    const name = draft.trim();
    if (!name) return;
    if (name === folder.name) {
      setAction(null);
      return;
    }
    void run(() => onRename(folder.id, name));
  }

  function renameKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape") return;
    // Escape undoes the rename; it should not close the whole dialog.
    event.preventDefault();
    event.stopPropagation();
    setAction(null);
  }

  return (
    <Dialog labelledBy="folders-title" onEscape={onClose} initialFocus={done} className="folder-dialog">
      <h2 id="folders-title" className="dialog-title">
        <Icon name="folder" size={20} />
        Manage folders
      </h2>

      {folders.length === 0 ? (
        <p className="dialog-text">There are no folders.</p>
      ) : (
        <ul className="folder-list">
          {folders.map((folder) => {
            const count = counts[folder.id] ?? 0;
            const renaming = action?.id === folder.id && action.mode === "rename";
            const deleting = action?.id === folder.id && action.mode === "delete";
            return (
              <li key={folder.id} className="folder-row">
                {renaming ? (
                  <form className="folder-edit" onSubmit={(event) => submitRename(event, folder)}>
                    <input
                      className="input"
                      aria-label={`New name for ${folder.name}`}
                      value={draft}
                      autoFocus
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={renameKeys}
                    />
                    <button type="submit" className="btn btn-small btn-primary" disabled={busy || !draft.trim()}>
                      Save
                    </button>
                    <button type="button" className="btn btn-small" onClick={() => setAction(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="folder-name">
                      <Icon name="folder" size={16} />
                      <span className="folder-name-text">{folder.name}</span>
                    </span>
                    <span className="folder-count">{itemsLabel(count)}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Rename ${folder.name}`}
                      title="Rename"
                      onClick={() => startRename(folder)}
                    >
                      <Icon name="edit" size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn is-danger"
                      aria-label={`Delete ${folder.name}`}
                      title="Delete"
                      onClick={() => startDelete(folder)}
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </>
                )}
                {deleting && (
                  <div className="folder-confirm" role="alert">
                    <p>
                      Delete the folder “{folder.name}”?{" "}
                      {count === 0
                        ? "It’s empty."
                        : `The ${itemsLabel(count)} in it ${count === 1 ? "moves" : "move"} to No folder. Nothing else is deleted.`}
                    </p>
                    <div className="folder-confirm-actions">
                      <button
                        type="button"
                        className="btn btn-small btn-danger-solid"
                        disabled={busy}
                        onClick={() => void run(() => onDelete(folder.id))}
                      >
                        {busy ? "Deleting…" : "Delete folder"}
                      </button>
                      <button type="button" className="btn btn-small" onClick={() => setAction(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button ref={done} type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
