import { useEffect, useState } from "react";

import { ConfirmPanel } from "../../components/ConfirmPanel";
import { CopyButton } from "../../components/CopyButton";
import { ErrorText } from "../../components/ErrorText";
import { Icon } from "../../components/Icon";
import { formatDate } from "../../lib/format";
import { api, toMessage, type FolderEntry, type ItemIndexEntry, type ItemPayload } from "../../lib/ipc";
import { AttachmentsCard } from "./AttachmentsCard";
import { CardDetail } from "./detail/CardDetail";
import { COPY_LABEL, type CopyControls, type CopyField } from "./detail/copy";
import { DetailHeader } from "./detail/DetailHeader";
import { LoginDetail } from "./detail/LoginDetail";
import { NoteDetail } from "./detail/NoteDetail";
import { SshHostDetail } from "./detail/SshHostDetail";
import { SshKeyDetail } from "./detail/SshKeyDetail";

type Props = {
  id: string;
  copyClearSecs: number;
  items: ItemIndexEntry[];
  folders?: FolderEntry[];
  /** Left out where editing is not offered. */
  onEdit?: (payload: ItemPayload) => void;
  onDeleted: () => void;
  /** Left out where there is no terminal. */
  onConnect?: (id: string) => void;
  /** The item was changed here, such as starring it, so the list should reload. */
  onChanged?: () => void;
  /** Open another item, such as the key an SSH host signs in with. */
  onSelect?: (id: string) => void;
  /** Changes when a sync finishes, so files that have just arrived show up. */
  refreshKey?: number;
};

const KIND_LABEL: Record<ItemPayload["type"], string> = {
  login: "Login",
  note: "Secure note",
  card: "Credit card",
  ssh_key: "SSH key",
  ssh_host: "SSH host",
};

/**
 * One item, read-only. This owns what every kind shares (loading, the favourite star, delete, the
 * copy countdown); what a kind shows lives in `detail/`.
 */
export function ItemDetail({
  id,
  copyClearSecs,
  items,
  folders = [],
  onEdit,
  onDeleted,
  onConnect,
  onChanged,
  onSelect,
  refreshKey = 0,
}: Props) {
  const [payload, setPayload] = useState<ItemPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<{ field: CopyField; secondsLeft: number; id: number } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const activeCopy = copied?.field ?? null;
  const copyId = copied?.id ?? null;
  const entry = items.find((item) => item.id === id);

  useEffect(() => {
    let active = true;
    api
      .itemGet(id)
      .then((loaded) => {
        if (active) setPayload(loaded);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, [id]);

  // Count down to the moment the Rust core clears the clipboard.
  useEffect(() => {
    if (copyId === null) return;
    const timer = window.setInterval(() => {
      setCopied((current) => {
        if (current === null || current.id !== copyId) return current;
        return current.secondsLeft <= 1 ? null : { ...current, secondsLeft: current.secondsLeft - 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [copyId]);

  async function copy(field: CopyField) {
    try {
      await api.itemCopyField(id, field);
      setCopied((current) => ({ field, secondsLeft: copyClearSecs, id: (current?.id ?? 0) + 1 }));
    } catch (err) {
      setError(toMessage(err));
    }
  }

  async function toggleFavorite() {
    if (!payload) return;
    const next = !(payload.favorite ?? false);
    try {
      await api.itemSetFavorite(id, next);
      setPayload({ ...payload, favorite: next });
      onChanged?.();
    } catch (err) {
      setError(toMessage(err));
    }
  }

  async function remove() {
    try {
      await api.itemDelete(id);
      onDeleted();
    } catch (err) {
      setError(toMessage(err));
    }
  }

  if (!payload) {
    return (
      <div className="pane detail">
        {error ? <ErrorText>{error}</ErrorText> : <p className="muted">Opening item…</p>}
      </div>
    );
  }

  const kind = KIND_LABEL[payload.type];
  const folderName = folders.find((folder) => folder.id === payload.folder_id)?.name ?? null;
  const copyControls: CopyControls = {
    active: activeCopy,
    copy: (field) => void copy(field),
    button: (field, label) => (
      <CopyButton label={label} done={activeCopy === field} onCopy={() => void copy(field)} />
    ),
  };

  return (
    <article className="pane detail">
      {copied && (
        <p className="toast" role="status">
          <Icon name="checkCircle" />
          {COPY_LABEL[copied.field]} copied. The clipboard clears in {copied.secondsLeft} s.
        </p>
      )}

      <DetailHeader
        item={payload}
        kind={kind}
        folderName={folderName}
        onToggleFavorite={() => void toggleFavorite()}
        onEdit={onEdit ? () => onEdit(payload) : undefined}
        onDelete={() => setConfirmingDelete(true)}
      />

      {confirmingDelete && (
        <ConfirmPanel
          question={`Delete ${payload.name} from all your devices? You can’t undo this.`}
          confirmLabel={`Delete ${kind.toLowerCase()}`}
          onConfirm={() => void remove()}
          onCancel={() => setConfirmingDelete(false)}
          focusCancel
        />
      )}

      {error && <ErrorText>{error}</ErrorText>}

      {payload.type === "login" && <LoginDetail id={id} item={payload} copy={copyControls} />}
      {payload.type === "card" && <CardDetail item={payload} copy={copyControls} />}
      {payload.type === "note" && <NoteDetail item={payload} copy={copyControls} />}
      {payload.type === "ssh_key" && (
        <SshKeyDetail id={id} item={payload} items={items} copy={copyControls} onSelect={onSelect} />
      )}
      {payload.type === "ssh_host" && (
        <SshHostDetail
          id={id}
          item={payload}
          items={items}
          copy={copyControls}
          onConnect={onConnect}
          onSelect={onSelect}
        />
      )}

      <AttachmentsCard itemId={id} mode="manage" refreshKey={refreshKey} onChanged={onChanged} />

      {entry && <p className="hint detail-edited">Edited {formatDate(entry.updated_at)}</p>}
    </article>
  );
}
