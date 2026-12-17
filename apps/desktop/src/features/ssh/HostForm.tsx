import { useState, type FormEvent } from "react";

import { FingerprintArt } from "../../components/FingerprintArt";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { formatDate } from "../../lib/format";
import {
  toMessage,
  type FolderEntry,
  type ItemIndexEntry,
  type ItemPayload,
  type SshAuth,
  type SshHostItem,
  type SshHostKey,
} from "../../lib/ipc";
import { EditorBar, FieldCard, FolderCard, NoteCard, TitleCard } from "../items/ItemParts";
import "../items/editor.css";

type Props = {
  id: string | null;
  item: SshHostItem | null;
  items: ItemIndexEntry[];
  folders?: FolderEntry[];
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  onCancel: () => void;
};

export function HostForm({ id, item, items, folders = [], onSave, onCancel }: Props) {
  const editing = item !== null;
  const [name, setName] = useState(item?.name ?? "");
  const [favorite, setFavorite] = useState(item?.favorite ?? false);
  const [folderId, setFolderId] = useState<string | null>(item?.folder_id ?? null);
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
    if (name.trim().length === 0) return "Give this SSH host a title.";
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
        favorite,
        folder_id: folderId,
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
    <form className="pane editor" onSubmit={submit}>
      <h1 className="visually-hidden">{editing ? "Edit SSH host" : "New SSH host"}</h1>
      <EditorBar
        onCancel={onCancel}
        submitLabel={editing ? "Save changes" : "Create SSH host"}
        busy={busy}
        favorite={favorite}
        onToggleFavorite={() => setFavorite((current) => !current)}
      />
      {error && (
        <ErrorText>
          {error}
        </ErrorText>
      )}

      <TitleCard id="host-name" kind="SSH host" value={name} onChange={setName} autoFocus />
      <FolderCard folders={folders} value={folderId} onChange={setFolderId} />

      <FieldCard>
        <div className="field-cell-grid">
          <div className="field-cell">
            <label htmlFor="host-hostname" className="cell-label">
              Hostname or IP address
            </label>
            <input
              id="host-hostname"
              className="cell-input mono"
              spellCheck={false}
              placeholder="server.example.com"
              value={hostname}
              onChange={(event) => setHostname(event.target.value)}
            />
          </div>
          <div className="field-cell">
            <label htmlFor="host-port" className="cell-label">
              Port
            </label>
            <input
              id="host-port"
              className="cell-input mono"
              inputMode="numeric"
              value={port}
              onChange={(event) => setPort(event.target.value)}
            />
          </div>
        </div>
        <div className="field-cell">
          <label htmlFor="host-username" className="cell-label">
            Username
          </label>
          <input
            id="host-username"
            className="cell-input mono"
            spellCheck={false}
            placeholder="deploy"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        <div className="field-cell">
          <span className="cell-label" id="host-auth-label">
            Sign in with
          </span>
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
        <div className="field-cell">
          <label htmlFor="host-reference" className="cell-label">
            {method === "key" ? "Identity key" : "Login"}
          </label>
          <select
            id="host-reference"
            className="cell-input cell-select"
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
      </FieldCard>

      <NoteCard id="host-notes" label="Notes" value={notes} onChange={setNotes} placeholder="Owner, purpose, maintenance window…" />

      {editing && hostKeys.length > 0 && (
        <section className="card cell-stack" aria-labelledby="host-keys-label">
          <div className="cell-head">
            <span className="cell-head-title" id="host-keys-label">
              <Icon name="shieldCheck" />
              Trusted host keys
            </span>
          </div>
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
                <Button
                  variant="danger"
                  size="small"
                  onClick={() => forget(key)}
                  aria-label={`Forget ${key.key_type} key`}
                >
                  Forget
                </Button>
              </div>
            ))}
          </div>
          <p className="hint">After you forget a key, you’re asked to check the server’s key again on the next connect.</p>
        </section>
      )}

      <p className="hint editor-foot">
        MyVault connects straight from this computer. The host key is checked the first time you connect.
      </p>
    </form>
  );
}
