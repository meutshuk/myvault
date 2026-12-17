import { useEffect, useState } from "react";

import { FingerprintArt } from "../../components/FingerprintArt";
import { Icon } from "../../components/Icon";
import { ItemGlyph } from "../../components/ItemGlyph";
import { publicKeyFingerprint } from "../../lib/fingerprint";
import { formatDate } from "../../lib/format";
import { api, toMessage, type FolderEntry, type ItemIndexEntry, type ItemPayload, type SshHostItem } from "../../lib/ipc";
import { formatExpiry, groupNumber, maskNumber } from "./cardFields";
import { OneTimeCode } from "./OneTimeCode";
import { AttachmentsCard } from "./AttachmentsCard";
import { FavoriteButton, FieldCard, ValueRow } from "./ItemParts";

type Props = {
  id: string;
  copyClearSecs: number;
  items: ItemIndexEntry[];
  folders?: FolderEntry[];
  onEdit: (payload: ItemPayload) => void;
  onDeleted: () => void;
  onConnect: (id: string) => void;
  /** The item was changed here, such as starring it, so the list should reload. */
  onChanged?: () => void;
  /** Open another item, such as the key an SSH host signs in with. */
  onSelect?: (id: string) => void;
  /** Changes when a sync finishes, so files that have just arrived show up. */
  refreshKey?: number;
};

type CopyField =
  | "username"
  | "password"
  | "content"
  | "public_key"
  | "cardholder_name"
  | "number"
  | "code"
  | "pin"
  | "totp";

/** The card values that stay hidden until asked for. */
type CardSecret = "number" | "code" | "pin";

const KIND_LABEL: Record<ItemPayload["type"], string> = {
  login: "Login",
  note: "Secure note",
  card: "Credit card",
  ssh_key: "SSH key",
  ssh_host: "SSH host",
};

const COPY_LABEL: Record<CopyField, string> = {
  username: "Username",
  password: "Password",
  content: "Note",
  public_key: "Public key",
  cardholder_name: "Cardholder name",
  number: "Card number",
  code: "Security code",
  pin: "PIN",
  totp: "One-time code",
};

/** Shows digits and symbols in their own colours so similar characters are easy to tell apart. */
function ColouredSecret({ value }: { value: string }) {
  return (
    <>
      {Array.from(value).map((char, index) => {
        const kind = /[0-9]/.test(char) ? "char-digit" : /[A-Za-z]/.test(char) ? undefined : "char-symbol";
        return (
          <span key={index} className={kind}>
            {char}
          </span>
        );
      })}
    </>
  );
}

function LinkedItem({ id, items, onSelect }: { id: string; items: ItemIndexEntry[]; onSelect?: (id: string) => void }) {
  const entry = items.find((item) => item.id === id);
  if (!entry) return <span className="muted">An item that no longer exists</span>;
  if (!onSelect) return <span>{entry.name}</span>;
  const icon = entry.item_type === "ssh_key" ? "key" : entry.item_type === "ssh_host" ? "terminal" : "login";
  return (
    <button type="button" className="link-item" onClick={() => onSelect(entry.id)}>
      <Icon name={icon} size={16} />
      <span>{entry.name}</span>
    </button>
  );
}

/** SSH hosts whose saved sign-in uses the given key. */
function useHostsUsingKey(keyId: string, items: ItemIndexEntry[], enabled: boolean) {
  const [hosts, setHosts] = useState<string[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const candidates = items.filter((item) => item.item_type === "ssh_host");
    Promise.all(
      candidates.map((host) =>
        api
          .itemGet(host.id)
          .then((payload) => (payload as SshHostItem).auth)
          .then((auth) => (auth?.method === "key" && auth.key_item_id === keyId ? host.id : null))
          .catch(() => null),
      ),
    ).then((ids) => {
      if (active) setHosts(ids.filter((value): value is string => value !== null));
    });
    return () => {
      active = false;
    };
  }, [keyId, items, enabled]);
  return hosts;
}

function useFingerprint(publicKey: string | null) {
  const [fingerprint, setFingerprint] = useState<{ key: string; value: string | null } | null>(null);
  useEffect(() => {
    if (!publicKey) return;
    let active = true;
    publicKeyFingerprint(publicKey)
      .then((value) => {
        if (active) setFingerprint({ key: publicKey, value });
      })
      .catch(() => {
        if (active) setFingerprint({ key: publicKey, value: null });
      });
    return () => {
      active = false;
    };
  }, [publicKey]);
  return fingerprint && fingerprint.key === publicKey ? fingerprint.value : null;
}

function KeyPicture({ fingerprint }: { fingerprint: string }) {
  return (
    <section className="card key-card" aria-label="Key fingerprint picture">
      <FingerprintArt fingerprint={fingerprint} label={`Picture of the key fingerprint ${fingerprint}`} />
      <div className="key-card-text">
        <h2 className="card-title">Fingerprint picture</h2>
        <p className="hint">
          To check a copy of this key elsewhere, run <code>ssh-keygen -lvf</code> on its public key file and compare
          the picture.
        </p>
      </div>
    </section>
  );
}

function HostKeyCard({ host }: { host: SshHostItem }) {
  if (host.host_keys.length === 0) {
    return (
      <section className="card key-card is-pending" aria-label="Host key">
        <span className="key-card-icon" aria-hidden="true">
          <Icon name="shieldCheck" size={22} />
        </span>
        <div className="key-card-text">
          <h2 className="card-title">Host key not checked yet</h2>
          <p className="hint">
            The first time you connect, MyVault shows the host’s key so you can compare it before trusting it.
          </p>
        </div>
      </section>
    );
  }
  return (
    <>
      {host.host_keys.map((key) => (
        <section key={key.fingerprint} className="card key-card is-trusted" aria-label="Trusted host key">
          <FingerprintArt
            fingerprint={key.fingerprint}
            tone="trust"
            label={`Picture of the trusted host key ${key.fingerprint}`}
          />
          <div className="key-card-text">
            <h2 className="card-title trust-title">
              <Icon name="shieldCheck" />
              Trusted host key
            </h2>
            <p className="mono key-card-fp">
              {key.key_type} {key.fingerprint}
            </p>
            <p className="hint">
              Trusted since {formatDate(key.added_at)}. If the host ever presents a different key, the connection is
              blocked.
            </p>
          </div>
        </section>
      ))}
    </>
  );
}

function NoteBlock({ text }: { text: string }) {
  return (
    <FieldCard>
      <ValueRow label="Note">
        <span className="prose">{text}</span>
      </ValueRow>
    </FieldCard>
  );
}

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
  const [revealed, setRevealed] = useState(false);
  const [revealedCard, setRevealedCard] = useState<ReadonlySet<CardSecret>>(new Set());
  const [copied, setCopied] = useState<{ field: CopyField; secondsLeft: number; id: number } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const activeCopy = copied?.field ?? null;
  const copyId = copied?.id ?? null;
  const entry = items.find((item) => item.id === id);
  const hostsUsingKey = useHostsUsingKey(id, items, payload?.type === "ssh_key");
  const fingerprint = useFingerprint(payload?.type === "ssh_key" && payload.public_key ? payload.public_key : null);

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

  function toggleCardSecret(field: CardSecret) {
    setRevealedCard((current) => {
      const next = new Set(current);
      if (!next.delete(field)) next.add(field);
      return next;
    });
  }

  /** A card value that is masked until revealed, with show and copy buttons. */
  function cardSecretRow(field: CardSecret, label: string, value: string, mask: string, shown: string) {
    const visible = revealedCard.has(field);
    return (
      <ValueRow
        label={label}
        mono
        actions={
          value ? (
            <>
              <button
                type="button"
                className="icon-btn"
                aria-pressed={visible}
                onClick={() => toggleCardSecret(field)}
                aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
                title={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
              >
                <Icon name={visible ? "eyeOff" : "eye"} />
              </button>
              {copyButton(field, label.toLowerCase())}
            </>
          ) : undefined
        }
      >
        {!value ? (
          <span className="muted">Not set</span>
        ) : visible ? (
          <span className="secret">{shown}</span>
        ) : (
          <span className="secret-mask" aria-label={`${label} hidden`}>
            {mask}
          </span>
        )}
      </ValueRow>
    );
  }

  function copyButton(field: CopyField, label: string) {
    const done = activeCopy === field;
    return (
      <button
        type="button"
        className={`icon-btn${done ? " is-done" : ""}`}
        onClick={() => void copy(field)}
        aria-label={`Copy ${label}`}
        title={`Copy ${label}`}
      >
        <Icon name={done ? "check" : "copy"} />
      </button>
    );
  }

  if (!payload) {
    return (
      <div className="pane detail">
        {error ? <p className="error-text">{error}</p> : <p className="muted">Opening item…</p>}
      </div>
    );
  }

  const kind = KIND_LABEL[payload.type];
  const folderName = folders.find((folder) => folder.id === payload.folder_id)?.name ?? null;

  return (
    <article className="pane detail">
      {copied && (
        <p className="toast" role="status">
          <Icon name="checkCircle" />
          {COPY_LABEL[copied.field]} copied. The clipboard clears in {copied.secondsLeft} s.
        </p>
      )}

      <header className="detail-head">
        <div className="detail-identity">
          <ItemGlyph type={payload.type} size="large" />
          <div className="detail-heading">
            <div className="detail-meta">
              <span className="detail-kind">{kind}</span>
              {folderName && (
                <span className="tag detail-folder" title={`Folder: ${folderName}`}>
                  <Icon name="folder" size={14} />
                  <span className="detail-folder-name">{folderName}</span>
                </span>
              )}
            </div>
            <h1 className="detail-title">{payload.name}</h1>
          </div>
        </div>
        <div className="detail-actions">
          <FavoriteButton favorite={payload.favorite ?? false} onToggle={() => void toggleFavorite()} />
          <button type="button" className="btn btn-small" onClick={() => onEdit(payload)}>
            <Icon name="edit" size={16} />
            Edit
          </button>
          <button
            type="button"
            className="btn btn-icon is-danger"
            aria-label={`Delete ${kind.toLowerCase()}…`}
            title={`Delete ${kind.toLowerCase()}`}
            onClick={() => setConfirmingDelete(true)}
          >
            <Icon name="trash" />
          </button>
        </div>
      </header>

      {confirmingDelete && (
        <div className="delete-confirm" role="alertdialog" aria-labelledby="delete-question">
          <p id="delete-question">Delete {payload.name} from all your devices? You can’t undo this.</p>
          <div className="form-actions">
            <button type="button" className="btn btn-danger-solid btn-small" onClick={() => void remove()}>
              Delete {kind.toLowerCase()}
            </button>
            <button type="button" className="btn btn-small" onClick={() => setConfirmingDelete(false)} autoFocus>
              Keep it
            </button>
          </div>
        </div>
      )}

      {error && <p className="error-text">{error}</p>}

      {payload.type === "login" && (
        <>
          <FieldCard>
            <ValueRow
              label="Email or username"
              actions={payload.username ? copyButton("username", "username") : undefined}
            >
              {payload.username || <span className="muted">Not set</span>}
            </ValueRow>
            <ValueRow
              label="Password"
              mono
              actions={
                payload.password ? (
                  <>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setRevealed((value) => !value)}
                      aria-label={revealed ? "Hide password" : "Show password"}
                      title={revealed ? "Hide password" : "Show password"}
                    >
                      <Icon name={revealed ? "eyeOff" : "eye"} />
                    </button>
                    {copyButton("password", "password")}
                  </>
                ) : undefined
              }
            >
              {!payload.password ? (
                <span className="muted">Not set</span>
              ) : revealed ? (
                <span className="secret">
                  <ColouredSecret value={payload.password} />
                </span>
              ) : (
                <span className="secret-mask" aria-label="Password hidden">
                  {"•".repeat(Math.min(payload.password.length, 16))}
                </span>
              )}
            </ValueRow>
            {payload.totp?.trim() && <OneTimeCode id={id} actions={copyButton("totp", "one-time code")} />}
          </FieldCard>

          <FieldCard>
            <div className="cell-stack">
              <span className="cell-label">Websites ({payload.urls.length})</span>
              {payload.urls.length === 0 ? (
                <span className="hint">No websites added</span>
              ) : (
                payload.urls.map((url) => (
                  <span key={url} className="website mono">
                    {url}
                  </span>
                ))
              )}
            </div>
          </FieldCard>

          {payload.notes && <NoteBlock text={payload.notes} />}
        </>
      )}

      {payload.type === "card" && (
        <>
          <FieldCard>
            <ValueRow
              label="Cardholder name"
              actions={payload.cardholder_name ? copyButton("cardholder_name", "cardholder name") : undefined}
            >
              {payload.cardholder_name || <span className="muted">Not set</span>}
            </ValueRow>
            {cardSecretRow("number", "Card number", payload.number, maskNumber(payload.number), groupNumber(payload.number))}
            <ValueRow label="Expiry" mono>
              {formatExpiry(payload.exp_month, payload.exp_year) || <span className="muted">Not set</span>}
            </ValueRow>
            {cardSecretRow("code", "Security code", payload.code, "•".repeat(Math.min(payload.code.length, 4)), payload.code)}
            {cardSecretRow("pin", "PIN", payload.pin, "•".repeat(Math.min(payload.pin.length, 12)), payload.pin)}
          </FieldCard>

          {payload.notes && <NoteBlock text={payload.notes} />}
        </>
      )}

      {payload.type === "note" && (
        <FieldCard>
          <div className="cell-stack">
            <div className="cell-head">
              <span className="cell-label">Encrypted note</span>
              {payload.content && (
                <button type="button" className="btn-link" onClick={() => void copy("content")} aria-label="Copy note">
                  <Icon name={activeCopy === "content" ? "check" : "copy"} size={16} />
                  Copy
                </button>
              )}
            </div>
            <pre className="note-content">{payload.content}</pre>
          </div>
        </FieldCard>
      )}

      {payload.type === "ssh_key" && (
        <>
          <FieldCard>
            <ValueRow label="Algorithm and fingerprint" mono>
              <span>{payload.key_type || "Unknown"}</span>
              {fingerprint && (
                <>
                  <span className="value-sep" aria-hidden="true">
                    {" • "}
                  </span>
                  <span>{fingerprint}</span>
                </>
              )}
            </ValueRow>
            <ValueRow label="Public key" mono alignTop actions={copyButton("public_key", "public key")}>
              <span className="public-key">{payload.public_key}</span>
            </ValueRow>
            <ValueRow label="Private key">
              <span className="muted">Kept encrypted in the vault. It never leaves this app.</span>
            </ValueRow>
            <ValueRow label="Key passphrase">{payload.passphrase ? "Set" : "None"}</ValueRow>
            <ValueRow label="Used by">
              {hostsUsingKey === null ? (
                <span className="muted">Checking…</span>
              ) : hostsUsingKey.length === 0 ? (
                <span className="muted">No saved SSH hosts sign in with this key</span>
              ) : (
                <span className="link-list">
                  {hostsUsingKey.map((hostId) => (
                    <LinkedItem key={hostId} id={hostId} items={items} onSelect={onSelect} />
                  ))}
                </span>
              )}
            </ValueRow>
          </FieldCard>
          {payload.notes && <NoteBlock text={payload.notes} />}
          {fingerprint && <KeyPicture fingerprint={fingerprint} />}
        </>
      )}

      {payload.type === "ssh_host" && (
        <>
          <section className="card connect-card" aria-label="Connect command">
            <div className="value-main">
              <span className="cell-label">Connect command</span>
              <code className="connect-command">
                ssh {payload.username}@{payload.hostname}
                {payload.port === 22 ? "" : ` -p ${payload.port}`}
              </code>
            </div>
            <button type="button" className="btn btn-primary btn-small" onClick={() => onConnect(id)}>
              <Icon name="terminal" size={16} />
              Connect
            </button>
          </section>

          <FieldCard>
            <div className="value-grid">
              <ValueRow label="Host / IP" mono>
                {payload.hostname}
              </ValueRow>
              <ValueRow label="Port" mono>
                {payload.port}
              </ValueRow>
            </div>
            <ValueRow label="Username" mono>
              {payload.username}
            </ValueRow>
            <ValueRow label={payload.auth.method === "key" ? "Identity key" : "Password from login"}>
              <span className="identity">
                <LinkedItem
                  id={payload.auth.method === "key" ? payload.auth.key_item_id : payload.auth.login_item_id}
                  items={items}
                  onSelect={onSelect}
                />
                <span className="tag tag-trust">Stored in vault</span>
              </span>
            </ValueRow>
          </FieldCard>

          {payload.notes && <NoteBlock text={payload.notes} />}
          <HostKeyCard host={payload} />
        </>
      )}

      <AttachmentsCard itemId={id} mode="manage" refreshKey={refreshKey} onChanged={onChanged} />

      {entry && <p className="hint detail-edited">Edited {formatDate(entry.updated_at)}</p>}
    </article>
  );
}
