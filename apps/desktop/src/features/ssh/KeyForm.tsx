import { useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { api, toMessage, type ItemPayload, type SshKeyItem } from "../../lib/ipc";

type Props = {
  id: string | null;
  item: SshKeyItem | null;
  onCreated: (id: string) => void;
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  onCancel: () => void;
};

const KEY_TYPES = [
  { value: "ssh-ed25519", label: "Ed25519 (recommended)" },
  { value: "ecdsa-sha2-nistp256", label: "ECDSA P-256" },
];

export function KeyForm({ id, item, onCreated, onSave, onCancel }: Props) {
  const editing = item !== null;
  const [mode, setMode] = useState<"generate" | "import">("generate");
  const [name, setName] = useState(item?.name ?? "");
  const [keyType, setKeyType] = useState("ssh-ed25519");
  const [privateKey, setPrivateKey] = useState("");
  const [passphrase, setPassphrase] = useState(item?.passphrase ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function chooseKeyFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setPrivateKey(text);
      setName((current) => current || file.name.replace(/\.[^.]+$/, ""));
      setError(null);
    } catch {
      setError("Could not read that file.");
    } finally {
      event.target.value = "";
    }
  }

  function validateName(): boolean {
    if (name.trim().length === 0) {
      setError("Give this key a name.");
      return false;
    }
    return true;
  }

  async function generate() {
    if (!validateName()) return;
    setBusy(true);
    setError(null);
    try {
      const summary = await api.sshKeyGenerate(name.trim(), keyType);
      onCreated(summary.id);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function importKey() {
    if (!validateName()) return;
    if (privateKey.trim().length === 0) {
      setError("Paste a private key to import.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const summary = await api.sshKeyImport(name.trim(), privateKey, passphrase);
      onCreated(summary.id);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdited(event: FormEvent) {
    event.preventDefault();
    if (!item || !validateName()) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(id, {
        ...item,
        name: name.trim(),
        passphrase,
        notes,
      });
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <form className="editor" onSubmit={saveEdited}>
        <h2 className="detail-title">Edit SSH key</h2>

        <label htmlFor="key-name">Name</label>
        <input
          id="key-name"
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />

        <label htmlFor="key-public">Public key</label>
        <textarea id="key-public" className="textarea" readOnly value={item.public_key} />

        <label htmlFor="key-passphrase">Passphrase</label>
        <input
          id="key-passphrase"
          className="input"
          type="password"
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
        />

        <label htmlFor="key-notes">Notes</label>
        <textarea
          id="key-notes"
          className="textarea"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />

        {error && <p className="error-text">{error}</p>}
        <div className="editor-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Save key
          </button>
          <button type="button" className="btn btn-quiet" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  return (
    <form
      className="editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (mode === "generate") void generate();
        else void importKey();
      }}
    >
      <h2 className="detail-title">New SSH key</h2>

      <div className="segmented" role="tablist" aria-label="Key source">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "generate"}
          className="segmented-option"
          onClick={() => setMode("generate")}
        >
          Generate
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "import"}
          className="segmented-option"
          onClick={() => setMode("import")}
        >
          Import
        </button>
      </div>

      <label htmlFor="key-name">Name</label>
      <input
        id="key-name"
        className="input"
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />

      {mode === "generate" ? (
        <>
          <label htmlFor="key-type">Key type</label>
          <select
            id="key-type"
            className="input"
            value={keyType}
            onChange={(event) => setKeyType(event.target.value)}
          >
            {KEY_TYPES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <p className="hint">
            The private key is generated in the Rust core and never leaves it.
          </p>
        </>
      ) : (
        <>
          <label htmlFor="key-private">Private key</label>
          <textarea
            id="key-private"
            className="textarea"
            placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
            value={privateKey}
            onChange={(event) => setPrivateKey(event.target.value)}
          />
          <div className="inline-field">
            <input
              ref={fileInputRef}
              type="file"
              hidden
              aria-label="Private key file"
              onChange={chooseKeyFile}
            />
            <button
              type="button"
              className="btn"
              onClick={() => fileInputRef.current?.click()}
            >
              Choose key file…
            </button>
            <span className="hint">Or paste the key above.</span>
          </div>
          <label htmlFor="key-passphrase">Passphrase (if the key has one)</label>
          <input
            id="key-passphrase"
            className="input"
            type="password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
          />
        </>
      )}

      {error && <p className="error-text">{error}</p>}
      <div className="editor-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {mode === "generate" ? "Generate key" : "Import key"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
