import { useEffect, useState } from "react";

import { CopyButton } from "../../components/CopyButton";
import { ErrorText } from "../../components/ErrorText";
import { IconButton } from "../../components/Button";
import { formatDate } from "../../lib/format";
import { api, toMessage, type FolderEntry, type HostRef, type ItemIndexEntry, type ItemPayload } from "../../lib/ipc";
import { ItemAlert } from "../security/ItemAlert";
import { AttachmentsCard } from "./AttachmentsCard";
import { CardDetail } from "./detail/CardDetail";
import { fieldNoun, type CopyButtonFor } from "./detail/copy";
import { DetailHeader } from "./detail/DetailHeader";
import { LoginDetail } from "./detail/LoginDetail";
import { NoteDetail } from "./detail/NoteDetail";
import { SshHostDetail } from "./detail/SshHostDetail";
import { SshKeyDetail } from "./detail/SshKeyDetail";
import { PasswordHistoryCard } from "./PasswordHistoryCard";
import { useCopyField } from "./useCopyField";
import "./items.css";

type Props = {
  id: string;
  copyClearSecs: number;
  items: ItemIndexEntry[];
  folders?: FolderEntry[];
  onEdit: (payload: ItemPayload) => void;
  onTrash: (payload: ItemPayload) => void;
  /** Left out where there is no terminal. */
  onConnect?: (id: string) => void;
  /** The item was changed here, such as starring it, so the list should reload. */
  onChanged?: () => void;
  /** Open another item, such as the key an SSH host signs in with. */
  onSelect?: (id: string) => void;
  /** Changes when the vault is read again, so what a sync brought shows up. */
  refreshKey?: number;
  /** Where the item fills the screen, how to leave it. */
  onBack?: () => void;
};

/** The SSH hosts that need this login or key; null until they are known. */
function useUsedBy(id: string, type: ItemPayload["type"] | undefined, refreshKey: number) {
  const [hosts, setHosts] = useState<HostRef[] | null>(null);
  useEffect(() => {
    if (type !== "login" && type !== "ssh_key") return;
    let active = true;
    api
      .itemUsedBy(id)
      .then((loaded) => {
        if (active) setHosts(loaded);
      })
      .catch(() => {
        // Not worth an error on the item: it is looked up again before the item is trashed.
        if (active) setHosts([]);
      });
    return () => {
      active = false;
    };
  }, [id, type, refreshKey]);
  return hosts;
}

/**
 * One item, read-only. This owns what every kind shares (loading, the favourite star, files,
 * copying); what a kind shows lives in `detail/`.
 */
export function ItemDetail({
  id,
  copyClearSecs,
  items,
  folders = [],
  onEdit,
  onTrash,
  onConnect,
  onChanged,
  onSelect,
  refreshKey = 0,
  onBack,
}: Props) {
  const [payload, setPayload] = useState<ItemPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const copyField = useCopyField(copyClearSecs);
  const usedBy = useUsedBy(id, payload?.type, refreshKey);
  const entry = items.find((item) => item.id === id);

  useEffect(() => {
    let active = true;
    api
      .itemGet(id)
      .then((loaded) => {
        if (!active) return;
        setPayload(loaded);
        setError(null);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, [id, refreshKey]);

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

  if (!payload) {
    return (
      <div className="pane detail">
        {onBack && (
          <div className="screen-bar">
            <IconButton icon="back" label="Back" iconSize={24} onClick={onBack} />
          </div>
        )}
        {error ? <ErrorText>{error}</ErrorText> : <p className="muted">Opening item…</p>}
      </div>
    );
  }

  const copy: CopyButtonFor = (field) => (
    <CopyButton label={fieldNoun(field)} onCopy={() => copyField(id, field)} />
  );

  return (
    <article className="pane detail">
      <DetailHeader
        item={payload}
        folderName={folders.find((folder) => folder.id === payload.folder_id)?.name ?? null}
        onToggleFavorite={() => void toggleFavorite()}
        onEdit={() => onEdit(payload)}
        onConnect={payload.type === "ssh_host" && onConnect ? () => onConnect(id) : undefined}
        onTrash={() => onTrash(payload)}
        onBack={onBack}
      />

      {error && <ErrorText>{error}</ErrorText>}

      {payload.type === "login" && (
        <ItemAlert id={id} websites={payload.urls.length} onEdit={() => onEdit(payload)} />
      )}
      {payload.type === "login" && (
        <LoginDetail id={id} item={payload} copy={copy} usedBy={usedBy} onSelect={onSelect} />
      )}
      {payload.type === "card" && <CardDetail item={payload} copy={copy} />}
      {payload.type === "note" && <NoteDetail item={payload} copy={copy} />}
      {payload.type === "ssh_key" && (
        <SshKeyDetail item={payload} copy={copy} usedBy={usedBy} onSelect={onSelect} />
      )}
      {payload.type === "ssh_host" && (
        <SshHostDetail item={payload} items={items} copy={copy} onSelect={onSelect} />
      )}

      {payload.type === "login" && (
        <PasswordHistoryCard id={id} copyClearSecs={copyClearSecs} refreshKey={refreshKey} onChanged={onChanged} />
      )}
      <AttachmentsCard itemId={id} mode="manage" refreshKey={refreshKey} onChanged={onChanged} />

      {entry && <p className="hint">Edited {formatDate(entry.updated_at)}</p>}
    </article>
  );
}
