import { useState, type FormEvent } from "react";

import type { ItemIndexEntry, ItemPayload, SshAuth, SshHostItem, SshHostKey } from "../../lib/ipc";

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
    if (name.trim().length === 0) return "Give this host a name.";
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
      setError(typeof err === "string" ? err : "Could not save the host.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="editor" onSubmit={submit}>
      <h2 className="detail-title">{editing ? "Edit SSH host" : "New SSH host"}</h2>

      <label htmlFor="host-name">Name</label>
      <input
        id="host-name"
        className="input"
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />

      <label htmlFor="host-hostname">Hostname or IP</label>
      <input
        id="host-hostname"
        className="input"
        value={hostname}
        onChange={(event) => setHostname(event.target.value)}
      />

      <label htmlFor="host-port">Port</label>
      <input
        id="host-port"
        className="input"
        inputMode="numeric"
        value={port}
        onChange={(event) => setPort(event.target.value)}
      />

      <label htmlFor="host-username">Username</label>
      <input
        id="host-username"
        className="input"
        value={username}
        onChange={(event) => setUsername(event.target.value)}
      />

      <label htmlFor="host-auth">Authentication</label>
      <select
        id="host-auth"
        className="input"
        value={method}
        onChange={(event) => {
          setMethod(event.target.value as "key" | "password");
          setReferenceId("");
        }}
      >
        <option value="key">SSH key</option>
        <option value="password">Password from a login</option>
      </select>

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

      <label htmlFor="host-notes">Notes</label>
      <textarea
        id="host-notes"
        className="textarea"
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
      />

      {editing && hostKeys.length > 0 && (
        <div className="trusted-keys">
          <span className="editor-section-label">Trusted host keys</span>
          {hostKeys.map((key) => (
            <div key={`${key.key_type}:${key.fingerprint}`} className="trusted-key">
              <span className="mono">{`${key.key_type} ${key.fingerprint}`}</span>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() =>
                  setHostKeys((current) =>
                    current.filter(
                      (candidate) =>
                        !(
                          candidate.key_type === key.key_type &&
                          candidate.fingerprint === key.fingerprint
                        ),
                    ),
                  )
                }
              >
                Forget
              </button>
            </div>
          ))}
        </div>
      )}

      {error && <p className="error-text">{error}</p>}
      <div className="editor-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {editing ? "Save host" : "Add host"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
