import { useState, type FormEvent } from "react";

import { FingerprintArt } from "../../components/FingerprintArt";
import { formatDate } from "../../lib/format";
import { toMessage, type ItemIndexEntry, type ItemPayload, type SshAuth, type SshHostItem, type SshHostKey } from "../../lib/ipc";
import "../items/editor.css";

type Props = {
  id: string | null;
  item: SshHostItem | null;
  items: ItemIndexEntry[];
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  onCancel: () => void;
};

export function HostForm({ id, item, items, onSave, onCancel }: Props) {
  const editing = item !== null;
  const [name, setName] = useState(item?.name ?? "");
  const [hostname, setHostname] = useState(item?.hostname ?? "");
  const [port, setPort] = useState(String(item?.port ?? 22));
  const [username, setUsername] = useState(item?.username ?? "");
  const [method, setMethod] = useState<"key" | "password">(item?.auth.method ?? "key");
  const [referenceId, setReferenceId] = useState<string>(() => {
    if (!item) return "";
    return item.auth.method === "key" ? item.auth.key_item_id : item.auth.login_item_id;
  });
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [hostKeys, setHostKeys] = useState<SshHostKey[]>(item?.host_keys ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const referenceOptions = items.filter((entry) =>
    method === "key" ? entry.item_type === "ssh_key" : entry.item_type === "login",
  );

  function validate(): string | null {
    if (name.trim().length === 0) return "Give this server a name.";
    if (hostname.trim().length === 0) return "Enter a hostname or IP address.";
    if (username.trim().length === 0) return "Enter the SSH username.";
    const parsedPort = Number(port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      return "Enter a port between 1 and 65535.";
    }
    if (referenceId.length === 0) {
      return method === "key" ? "Choose an SSH key." : "Choose a login to take the password from.";
    }
    return null;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    const auth: SshAuth =
      method === "key"
        ? { method: "key", key_item_id: referenceId }
        : { method: "password", login_item_id: referenceId };

    setBusy(true);
    setError(null);
    try {
      await onSave(id, {
        type: "ssh_host",
        schema_version: item?.schema_version,
        name: name.trim(),
        hostname: hostname.trim(),
        port: Number(port),
        username: username.trim(),
        auth,
        host_keys: hostKeys,
        notes,
      });
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function forget(key: SshHostKey) {
    setHostKeys((current) =>
      current.filter(
        (candidate) => !(candidate.key_type === key.key_type && candidate.fingerprint === key.fingerprint),
      ),
    );
  }

  return (
    <form className="editor" onSubmit={submit}>
      <h1 className="page-title">{editing ? "Edit server" : "New server"}</h1>
      <p className="editor-intro">
        MyVault connects straight from this computer. The server’s host key is checked the first time you
        connect.
      </p>

      <div className="field">
        <label htmlFor="host-name">Name</label>
        <input id="host-name" className="input" value={name} autoFocus onChange={(event) => setName(event.target.value)} />
      </div>

      <div className="field-pair">
        <div className="field">
          <label htmlFor="host-hostname">Hostname or IP address</label>
          <input
            id="host-hostname"
            className="input mono"
            spellCheck={false}
            value={hostname}
            onChange={(event) => setHostname(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="host-port">Port</label>
          <input
            id="host-port"
            className="input mono"
            inputMode="numeric"
            value={port}
            onChange={(event) => setPort(event.target.value)}
          />
        </div>
      </div>

      <div className="field">
        <label htmlFor="host-username">Username</label>
        <input
          id="host-username"
          className="input mono"
          spellCheck={false}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
      </div>

      <div className="field">
        <span className="field-label" id="host-auth-label">
          Sign in with
        </span>
        <div className="choice-row">
          <div className="segmented" role="group" aria-labelledby="host-auth-label">
            <button
              type="button"
              className="segmented-option"
              aria-pressed={method === "key"}
              onClick={() => {
                if (method !== "key") setReferenceId("");
                setMethod("key");
              }}
            >
              SSH key
            </button>
            <button
              type="button"
              className="segmented-option"
              aria-pressed={method === "password"}
              onClick={() => {
                if (method !== "password") setReferenceId("");
                setMethod("password");
              }}
            >
              Password from a login
            </button>
          </div>
        </div>
      </div>

      <div className="field">
        <label htmlFor="host-reference">{method === "key" ? "Key" : "Login"}</label>
        <select
          id="host-reference"
          className="input"
          value={referenceId}
          onChange={(event) => setReferenceId(event.target.value)}
        >
          <option value="">Choose…</option>
          {referenceOptions.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
        {referenceOptions.length === 0 && (
          <p className="hint">
            {method === "key"
              ? "No SSH keys saved yet. Add one from New item, then come back."
              : "No logins saved yet. Add one from New item, then come back."}
          </p>
        )}
      </div>

      <div className="field">
        <label htmlFor="host-notes">Notes</label>
        <textarea
          id="host-notes"
          className="textarea textarea-prose"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>

      {editing && hostKeys.length > 0 && (
        <div className="field">
          <span className="field-label">Trusted host keys</span>
          <div className="trusted-keys">
            {hostKeys.map((key) => (
              <div key={`${key.key_type}:${key.fingerprint}`} className="trusted-key">
                <FingerprintArt
                  fingerprint={key.fingerprint}
                  tone="trust"
                  cell={4}
                  label={`Picture of the trusted host key ${key.fingerprint}`}
                />
                <span className="trusted-key-text">
                  <span className="mono">
                    {key.key_type} {key.fingerprint}
                  </span>
                  <span className="hint">Trusted since {formatDate(key.added_at)}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => forget(key)}
                  aria-label={`Forget ${key.key_type} key`}
                >
                  Forget
                </button>
              </div>
            ))}
          </div>
          <p className="hint">After you forget a key, you’re asked to check the server’s key again on the next connect.</p>
        </div>
      )}

      {error && <p className="error-text">{error}</p>}
      <div className="form-actions editor-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {editing ? "Save changes" : "Save server"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
