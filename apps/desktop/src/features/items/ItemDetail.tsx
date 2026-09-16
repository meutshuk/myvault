import { useEffect, useState } from "react";
import { api, toMessage, type ItemPayload } from "../../lib/ipc";

type Props = {
  id: string;
  copyClearSecs: number;
  onEdit: (payload: ItemPayload) => void;
  onDeleted: () => void;
};

type LedgerRowProps = {
  label: string;
  value: string;
  mono?: boolean;
  masked?: boolean;
  revealed?: boolean;
  onToggleReveal?: () => void;
  onCopy?: () => void;
  copied?: boolean;
};

function LedgerRow({
  label,
  value,
  mono = false,
  masked = false,
  revealed = true,
  onToggleReveal,
  onCopy,
  copied = false,
}: LedgerRowProps) {
  return (
    <div className="ledger-row">
      <span className="ledger-label">{label}</span>
      <span className={`ledger-value${mono ? " is-secret" : ""}`}>
        {masked && !revealed ? "•".repeat(Math.min(value.length, 16)) : value}
      </span>
      <span className="ledger-actions">
        {onToggleReveal && (
          <button type="button" className="btn btn-quiet" onClick={onToggleReveal}>
            {revealed ? "Hide" : "Show"}
          </button>
        )}
        {onCopy && (
          <button
            type="button"
            className="btn btn-quiet"
            onClick={onCopy}
            aria-label={`Copy ${label.toLowerCase()}`}
          >
            Copy
          </button>
        )}
        {copied && <span className="copy-note">Copied</span>}
      </span>
    </div>
  );
}

export function ItemDetail({ id, copyClearSecs, onEdit, onDeleted }: Props) {
  const [payload, setPayload] = useState<ItemPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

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

  async function copy(field: string) {
    try {
      await api.itemCopyField(id, field);
      setCopied(field);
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
      <div className="detail">
        {error ? <p className="error-text">{error}</p> : <p className="muted">Opening item…</p>}
      </div>
    );
  }

  return (
    <article className="detail">
      <header className="detail-head">
        <div>
          <h2 className="detail-title">{payload.name}</h2>
          <p className="detail-kind">{payload.type === "login" ? "Login" : "Secure note"}</p>
        </div>
        <div className="detail-actions">
          <button type="button" className="btn" onClick={() => onEdit(payload)}>
            Edit
          </button>
          {confirmingDelete ? (
            <>
              <button type="button" className="btn btn-danger" onClick={remove}>
                Confirm delete
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => setConfirmingDelete(false)}
              >
                Keep
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => setConfirmingDelete(true)}
            >
              Delete
            </button>
          )}
        </div>
      </header>

      {error && <p className="error-text">{error}</p>}

      <div className="ledger">
        {payload.type === "login" ? (
          <>
            <LedgerRow
              label="Username"
              value={payload.username}
              mono
              onCopy={() => copy("username")}
              copied={copied === "username"}
            />
            <LedgerRow
              label="Password"
              value={payload.password}
              mono
              masked
              revealed={revealed}
              onToggleReveal={() => setRevealed((value) => !value)}
              onCopy={() => copy("password")}
              copied={copied === "password"}
            />
            {payload.urls.length > 0 && (
              <LedgerRow label="URLs" value={payload.urls.join("\n")} mono />
            )}
            {payload.notes && <LedgerRow label="Notes" value={payload.notes} />}
          </>
        ) : (
          <LedgerRow
            label="Content"
            value={payload.content}
            mono
            onCopy={() => copy("content")}
            copied={copied === "content"}
          />
        )}
      </div>

      {copied && (
        <p className="copy-note">Copied. The clipboard clears in {copyClearSecs} seconds.</p>
      )}
    </article>
  );
}
