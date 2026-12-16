import { useCallback, useEffect, useState } from "react";

import { Icon } from "../../components/Icon";
import { formatBytes } from "../../lib/format";
import { api, toMessage, type AttachmentInfo } from "../../lib/ipc";

type Props = {
  /** The saved item the files belong to, or null while the item is still new. */
  itemId: string | null;
  /**
   * "manage" is the item page, where files are added, saved and removed. "view" is the
   * editor, which lists the files but does not change them, so Cancel stays honest.
   */
  mode: "manage" | "view";
  /** Changes when a sync finishes, so files that have just arrived show up. */
  refreshKey?: number;
  /** A file was added or removed, so the item changed. */
  onChanged?: () => void;
};

const STATE_LABEL: Partial<Record<AttachmentInfo["state"], string>> = {
  pending_upload: "Waiting to upload",
  missing: "Waiting to download",
};

/** The files attached to an item. The bytes stay in the Rust core; this only asks it to act. */
export function AttachmentsCard({ itemId, mode, refreshKey = 0, onChanged }: Props) {
  const [files, setFiles] = useState<AttachmentInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (itemId === null) return [];
    return api.attachmentList(itemId);
  }, [itemId]);

  useEffect(() => {
    let active = true;
    load()
      .then((list) => {
        if (active) setFiles(list);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, [load, refreshKey]);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function addFile() {
    if (itemId === null) return;
    void run(async () => {
      const added = await api.attachmentAdd(itemId);
      if (!added) return null; // The picker was cancelled.
      setFiles(await load());
      onChanged?.();
      return `Added ${added.file_name}.`;
    });
  }

  function saveFile(file: AttachmentInfo) {
    if (itemId === null) return;
    void run(async () => {
      const saved = await api.attachmentSaveAs(itemId, file.id);
      return saved ? `Saved ${file.file_name}.` : null;
    });
  }

  function removeFile(file: AttachmentInfo) {
    if (itemId === null) return;
    setConfirmingRemove(null);
    void run(async () => {
      await api.attachmentRemove(itemId, file.id);
      setFiles(await load());
      onChanged?.();
      return `Removed ${file.file_name}.`;
    });
  }

  const manage = mode === "manage" && itemId !== null;
  const hint =
    itemId === null
      ? "Save the item to add files."
      : mode === "view"
        ? "Add or remove files from the item page."
        : "Up to 10 MB per file. Files are encrypted with the item.";

  return (
    <section className="card cell-stack" aria-label="Attachments">
      <div className="cell-head">
        <span className="cell-head-title">
          <Icon name="attach" />
          Attachments
        </span>
        {manage && (
          <button type="button" className="btn btn-small" onClick={addFile} disabled={busy}>
            <Icon name="plus" size={16} />
            Add file
          </button>
        )}
      </div>

      {files.length > 0 && (
        <ul className="attachment-list">
          {files.map((file) => {
            const label = STATE_LABEL[file.state];
            const confirming = confirmingRemove === file.id;
            return (
              <li key={file.id} className="attachment-row">
                <div className="attachment-main">
                  <span className="attachment-name">{file.file_name}</span>
                  <span className="attachment-meta">
                    <span className="attachment-size">{formatBytes(file.size)}</span>
                    {label && <span className="tag">{label}</span>}
                  </span>
                </div>
                {manage && !confirming && (
                  <div className="attachment-actions">
                    <button
                      type="button"
                      className="btn btn-small"
                      onClick={() => saveFile(file)}
                      disabled={busy || file.state === "missing"}
                      aria-label={`Save ${file.file_name} as…`}
                      title={file.state === "missing" ? "Not downloaded to this device yet" : undefined}
                    >
                      Save as…
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      onClick={() => setConfirmingRemove(file.id)}
                      disabled={busy}
                      aria-label={`Remove ${file.file_name}`}
                    >
                      Remove
                    </button>
                  </div>
                )}
                {manage && confirming && (
                  <div className="attachment-confirm" role="alertdialog" aria-label={`Remove ${file.file_name}?`}>
                    <span>Remove from all your devices?</span>
                    <button
                      type="button"
                      className="btn btn-small btn-danger-solid"
                      onClick={() => removeFile(file)}
                    >
                      Remove file
                    </button>
                    <button type="button" className="btn btn-small" onClick={() => setConfirmingRemove(null)} autoFocus>
                      Keep it
                    </button>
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
      {notice && (
        <p className="hint" role="status">
          {notice}
        </p>
      )}
      <p className="hint">{hint}</p>
    </section>
  );
}
