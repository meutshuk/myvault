import { useEffect, useState, type ReactNode } from "react";

import { FingerprintArt } from "../../components/FingerprintArt";
import { Icon } from "../../components/Icon";
import { ItemGlyph } from "../../components/ItemGlyph";
import { publicKeyFingerprint } from "../../lib/fingerprint";
import { formatDate } from "../../lib/format";
import { api, toMessage, type ItemIndexEntry, type ItemPayload, type SshHostItem } from "../../lib/ipc";

type Props = {
  id: string;
  copyClearSecs: number;
  items: ItemIndexEntry[];
  onEdit: (payload: ItemPayload) => void;
  onDeleted: () => void;
  onConnect: (id: string) => void;
  /** Open another item, such as the key a server signs in with. */
  onSelect?: (id: string) => void;
};

type CopyField = "username" | "password" | "content" | "public_key";

const KIND_LABEL: Record<ItemPayload["type"], string> = {
  login: "Login",
  note: "Secure note",
  ssh_key: "SSH key",
  ssh_host: "Server",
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

type FieldProps = {
  label: string;
  children: ReactNode;
  mono?: boolean;
  actions?: ReactNode;
  status?: ReactNode;
};

function Field({ label, children, mono = false, actions, status }: FieldProps) {
  return (
    <div className="field-row">
      <span className="field-row-label">{label}</span>
      <div className="field-row-main">
        <div className={`field-row-value${mono ? " mono" : ""}`}>{children}</div>
        {status && (
          <p className="field-row-status" role="status">
            {status}
          </p>
        )}
      </div>
      {actions && <div className="field-row-actions">{actions}</div>}
    </div>
  );
}

function LinkedItem({ id, items, onSelect }: { id: string; items: ItemIndexEntry[]; onSelect?: (id: string) => void }) {
  const entry = items.find((item) => item.id === id);
  if (!entry) return <span className="muted">An item that no longer exists</span>;
  if (!onSelect) return <span>{entry.name}</span>;
  return (
    <button type="button" className="link-item" onClick={() => onSelect(entry.id)}>
      <ItemGlyph type={entry.item_type} name={entry.name} />
      <span>{entry.name}</span>
    </button>
  );
}

/** Servers whose saved sign-in uses the given key. */
function useServersUsingKey(keyId: string, items: ItemIndexEntry[], enabled: boolean) {
  const [servers, setServers] = useState<string[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const hosts = items.filter((item) => item.item_type === "ssh_host");
    Promise.all(
      hosts.map((host) =>
        api
          .itemGet(host.id)
          .then((payload) => (payload as SshHostItem).auth)
          .then((auth) => (auth?.method === "key" && auth.key_item_id === keyId ? host.id : null))
          .catch(() => null),
      ),
    ).then((ids) => {
      if (active) setServers(ids.filter((value): value is string => value !== null));
    });
    return () => {
      active = false;
    };
  }, [keyId, items, enabled]);
  return servers;
}

function KeyFingerprint({ publicKey }: { publicKey: string }) {
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    publicKeyFingerprint(publicKey)
      .then((value) => {
        if (active) setFingerprint(value);
      })
      .catch(() => {
        if (active) setFingerprint(null);
      });
    return () => {
      active = false;
    };
  }, [publicKey]);
  if (!fingerprint) return null;
  return (
    <section className="key-card" aria-label="Key fingerprint">
      <FingerprintArt fingerprint={fingerprint} label={`Picture of the key fingerprint ${fingerprint}`} />
      <div className="key-card-text">
        <h3 className="card-title">Fingerprint</h3>
        <p className="mono key-card-fp">{fingerprint}</p>
        <p className="hint">
          To check a copy of this key elsewhere, run <code>ssh-keygen -lf</code> on its public key file and
          compare.
        </p>
      </div>
    </section>
  );
}

function HostKeyCard({ host }: { host: SshHostItem }) {
  if (host.host_keys.length === 0) {
    return (
      <section className="key-card is-pending" aria-label="Host key">
        <span className="key-card-icon" aria-hidden="true">
          <Icon name="shieldCheck" size={22} />
        </span>
        <div className="key-card-text">
          <h3 className="card-title">Host key not checked yet</h3>
          <p className="hint">
            The first time you connect, MyVault shows the server’s key so you can compare it before trusting it.
          </p>
        </div>
      </section>
    );
  }
  return (
    <>
      {host.host_keys.map((key) => (
        <section key={key.fingerprint} className="key-card is-trusted" aria-label="Trusted host key">
          <FingerprintArt
            fingerprint={key.fingerprint}
            tone="trust"
            label={`Picture of the trusted host key ${key.fingerprint}`}
          />
          <div className="key-card-text">
            <h3 className="card-title trust-title">
              <Icon name="shieldCheck" />
              Trusted host key
            </h3>
            <p className="mono key-card-fp">
              {key.key_type} {key.fingerprint}
            </p>
            <p className="hint">
              Trusted since {formatDate(key.added_at)}. If the server ever presents a different key, the
              connection is blocked.
            </p>
          </div>
        </section>
      ))}
    </>
  );
}

export function ItemDetail({ id, copyClearSecs, items, onEdit, onDeleted, onConnect, onSelect }: Props) {
  const [payload, setPayload] = useState<ItemPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState<{ field: CopyField; secondsLeft: number; id: number } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const activeCopy = copied?.field ?? null;
  const copyId = copied?.id ?? null;
  const entry = items.find((item) => item.id === id);
  const servers = useServersUsingKey(id, items, payload?.type === "ssh_key");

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

  async function remove() {
    try {
      await api.itemDelete(id);
      onDeleted();
    } catch (err) {
      setError(toMessage(err));
    }
  }

  function copyButton(field: CopyField, label: string) {
    return (
      <button type="button" className="btn btn-quiet" onClick={() => void copy(field)} aria-label={`Copy ${label}`}>
        <Icon name={activeCopy === field ? "check" : "copy"} size={14} />
        Copy
      </button>
    );
  }

  function copyStatus(field: CopyField) {
    if (activeCopy !== field) return undefined;
    return (
      <>
        <Icon name="check" size={13} />
        Copied. The clipboard clears in {copied?.secondsLeft} s.
      </>
    );
  }

  if (!payload) {
    return (
      <div className="detail">
        {error ? <p className="error-text">{error}</p> : <p className="muted">Opening item…</p>}
      </div>
    );
  }

  const kind =
    payload.type === "ssh_key" && payload.key_type
      ? `SSH key, ${payload.key_type}`
      : payload.type === "ssh_host"
        ? `Server, ${payload.username}@${payload.hostname}${payload.port === 22 ? "" : `:${payload.port}`}`
        : KIND_LABEL[payload.type];

  let primary: ReactNode = null;
  if (payload.type === "login" && payload.password) {
    primary = (
      <button type="button" className="btn btn-primary" onClick={() => void copy("password")}>
        <Icon name="copy" />
        Copy password
      </button>
    );
  } else if (payload.type === "ssh_host") {
    primary = (
      <button type="button" className="btn btn-primary" onClick={() => onConnect(id)}>
        <Icon name="terminal" />
        Connect
      </button>
    );
  } else if (payload.type === "ssh_key") {
    primary = (
      <button type="button" className="btn btn-primary" onClick={() => void copy("public_key")}>
        <Icon name="copy" />
        Copy public key
      </button>
    );
  } else if (payload.type === "note" && payload.content) {
    primary = (
      <button type="button" className="btn btn-primary" onClick={() => void copy("content")}>
        <Icon name="copy" />
        Copy note
      </button>
    );
  }

  return (
    <article className="detail">
      <header className="detail-head">
        <ItemGlyph type={payload.type} name={payload.name} size="large" />
        <div className="detail-heading">
          <h1 className="detail-title">{payload.name}</h1>
          <p className={`detail-kind${payload.type === "ssh_host" ? " mono" : ""}`}>{kind}</p>
        </div>
        <div className="detail-actions">
          {primary}
          <button type="button" className="btn" onClick={() => onEdit(payload)}>
            Edit
          </button>
        </div>
      </header>

      {error && <p className="error-text">{error}</p>}

      <div className="fields">
        {payload.type === "login" && (
          <>
            {payload.username && (
              <Field
                label="Username"
                mono
                actions={copyButton("username", "username")}
                status={copyStatus("username")}
              >
                {payload.username}
              </Field>
            )}
            {payload.password && (
              <Field
                label="Password"
                mono
                status={copyStatus("password")}
                actions={
                  <>
                    <button type="button" className="btn btn-quiet" onClick={() => setRevealed((value) => !value)}>
                      <Icon name={revealed ? "eyeOff" : "eye"} size={14} />
                      {revealed ? "Hide" : "Show"}
                    </button>
                    {copyButton("password", "password")}
                  </>
                }
              >
                {revealed ? (
                  <span className="secret">
                    <ColouredSecret value={payload.password} />
                  </span>
                ) : (
                  <span className="secret-mask" aria-label="Password hidden">
                    {"•".repeat(Math.min(payload.password.length, 16))}
                  </span>
                )}
              </Field>
            )}
            {payload.urls.length > 0 && (
              <Field label={payload.urls.length === 1 ? "Website" : "Websites"} mono>
                {payload.urls.map((url) => (
                  <span key={url} className="field-line">
                    {url}
                  </span>
                ))}
              </Field>
            )}
            {payload.notes && (
              <Field label="Notes">
                <span className="prose">{payload.notes}</span>
              </Field>
            )}
          </>
        )}

        {payload.type === "note" && (
          <Field label="Note" actions={copyButton("content", "note")} status={copyStatus("content")}>
            <span className="prose">{payload.content}</span>
          </Field>
        )}

        {payload.type === "ssh_key" && (
          <>
            <Field
              label="Public key"
              mono
              actions={copyButton("public_key", "public key")}
              status={copyStatus("public_key")}
            >
              <span className="public-key">{payload.public_key}</span>
            </Field>
            <Field label="Private key">Kept encrypted in the vault. It never leaves this app.</Field>
            <Field label="Passphrase">{payload.passphrase ? "Set" : "None"}</Field>
            <Field label="Used by">
              {servers === null ? (
                <span className="muted">Checking…</span>
              ) : servers.length === 0 ? (
                <span className="muted">No saved servers sign in with this key</span>
              ) : (
                <span className="link-list">
                  {servers.map((serverId) => (
                    <LinkedItem key={serverId} id={serverId} items={items} onSelect={onSelect} />
                  ))}
                </span>
              )}
            </Field>
            {payload.notes && (
              <Field label="Notes">
                <span className="prose">{payload.notes}</span>
              </Field>
            )}
          </>
        )}

        {payload.type === "ssh_host" && (
          <>
            <Field label="Address" mono>
              {payload.hostname}
            </Field>
            <Field label="Port" mono>
              {payload.port}
            </Field>
            <Field label="Username" mono>
              {payload.username}
            </Field>
            <Field label={payload.auth.method === "key" ? "Signs in with key" : "Signs in with password"}>
              <LinkedItem
                id={payload.auth.method === "key" ? payload.auth.key_item_id : payload.auth.login_item_id}
                items={items}
                onSelect={onSelect}
              />
            </Field>
            {payload.notes && (
              <Field label="Notes">
                <span className="prose">{payload.notes}</span>
              </Field>
            )}
          </>
        )}
      </div>

      {payload.type === "ssh_host" && <HostKeyCard host={payload} />}
      {payload.type === "ssh_key" && payload.public_key && <KeyFingerprint publicKey={payload.public_key} />}

      <footer className="detail-foot">
        {entry && <p className="hint">Edited {formatDate(entry.updated_at)}</p>}
        {confirmingDelete ? (
          <div className="delete-confirm" role="alertdialog" aria-labelledby="delete-question">
            <p id="delete-question">
              Delete {payload.name} from all your devices? You can’t undo this.
            </p>
            <div className="form-actions">
              <button type="button" className="btn btn-danger-solid" onClick={() => void remove()}>
                Delete {KIND_LABEL[payload.type].toLowerCase()}
              </button>
              <button type="button" className="btn" onClick={() => setConfirmingDelete(false)} autoFocus>
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn-link btn-link-danger" onClick={() => setConfirmingDelete(true)}>
            Delete {KIND_LABEL[payload.type].toLowerCase()}…
          </button>
        )}
      </footer>
    </article>
  );
}
