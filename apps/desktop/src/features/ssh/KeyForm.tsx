import { useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { api, toMessage, type FolderEntry, type ItemPayload, type SshKeyItem } from "../../lib/ipc";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { EditorBar, FieldCard, FolderCard, NoteCard, TitleCard } from "../items/ItemParts";
import "../items/editor.css";

type Props = {
  id: string | null;
  item: SshKeyItem | null;
  folders?: FolderEntry[];
  onCreated: (id: string) => void;
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  onCancel: () => void;
};

const KEY_TYPES = [
  { value: "ssh-ed25519", label: "Ed25519 (recommended)" },
  { value: "ecdsa-sha2-nistp256", label: "ECDSA P-256" },
];

export function KeyForm({ id, item, folders = [], onCreated, onSave, onCancel }: Props) {
  const editing = item !== null;
  const [mode, setMode] = useState<"generate" | "import">("generate");
  const [name, setName] = useState(item?.name ?? "");
  const [favorite, setFavorite] = useState(item?.favorite ?? false);
  const [folderId, setFolderId] = useState<string | null>(item?.folder_id ?? null);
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
      setError("Couldn’t read that file. Try choosing it again.");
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

  /** The key is created in the Rust core, so the star and folder are set on it afterwards. */
  async function organiseNewKey(keyId: string) {
    try {
      if (favorite) await api.itemSetFavorite(keyId, true);
      if (folderId) await api.itemSetFolder(keyId, folderId);
    } catch {
      // The key exists; the star and folder can be set again by editing it.
    }
  }

  async function generate() {
    if (!validateName()) return;
    setBusy(true);
    setError(null);
    try {
      const summary = await api.sshKeyGenerate(name.trim(), keyType);
      await organiseNewKey(summary.id);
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
      setError("Paste a private key or choose a key file to import.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const summary = await api.sshKeyImport(name.trim(), privateKey, passphrase);
      await organiseNewKey(summary.id);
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
        favorite,
        folder_id: folderId,
      });
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    const algorithm = item.public_key.trim().split(/\s+/)[0] || "Unknown";
    return (
      <form className="pane editor" onSubmit={saveEdited}>
        <h1 className="visually-hidden">Edit SSH key</h1>
        <EditorBar
          onCancel={onCancel}
          submitLabel="Save changes"
          busy={busy}
          favorite={favorite}
          onToggleFavorite={() => setFavorite((current) => !current)}
        />
        {error && (
          <ErrorText>
            {error}
          </ErrorText>
        )}

        <TitleCard id="key-name" kind="SSH key" value={name} onChange={setName} />
        <FolderCard folders={folders} value={folderId} onChange={setFolderId} />

        <FieldCard>
          <div className="field-cell">
            <span className="cell-label">Algorithm</span>
            <span className="cell-value mono">{algorithm}</span>
          </div>
          <div className="field-cell">
            <label htmlFor="key-public" className="cell-label">
              Public key
            </label>
            <textarea
              id="key-public"
              className="cell-input cell-textarea mono is-readonly"
              rows={3}
              readOnly
              value={item.public_key}
            />
            <p className="hint">The key pair itself can’t be changed. Create a new key to replace it.</p>
          </div>
          <div className="field-cell">
            <label htmlFor="key-passphrase" className="cell-label">
              Key passphrase
            </label>
            <input
              id="key-passphrase"
              className="cell-input mono"
              type="password"
              placeholder="No passphrase"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </div>
        </FieldCard>

        <NoteCard id="key-notes" label="Notes" value={notes} onChange={setNotes} />
      </form>
    );
  }

  return (
    <form
      className="pane editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (mode === "generate") void generate();
        else void importKey();
      }}
    >
      <h1 className="visually-hidden">New SSH key</h1>
      <EditorBar
        onCancel={onCancel}
        submitLabel={mode === "generate" ? "Generate key" : "Import key"}
        busy={busy}
        favorite={favorite}
        onToggleFavorite={() => setFavorite((current) => !current)}
      />
      {error && (
        <ErrorText>
          {error}
        </ErrorText>
      )}

      <TitleCard id="key-name" kind="SSH key" value={name} onChange={setName} autoFocus />
      <FolderCard folders={folders} value={folderId} onChange={setFolderId} />

      <FieldCard>
        <div className="field-cell">
          <span className="cell-label" id="key-source-label">
            Key source
          </span>
          <div className="segmented" role="group" aria-labelledby="key-source-label">
            <button
              type="button"
              aria-pressed={mode === "generate"}
              className="segmented-option"
              onClick={() => setMode("generate")}
            >
              Generate a new key
            </button>
            <button
              type="button"
              aria-pressed={mode === "import"}
              className="segmented-option"
              onClick={() => setMode("import")}
            >
              Import a key
            </button>
          </div>
        </div>

        {mode === "generate" ? (
          <div className="field-cell">
            <label htmlFor="key-type" className="cell-label">
              Key algorithm
            </label>
            <select
              id="key-type"
              className="cell-input cell-select"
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
              The private key is created inside MyVault and never leaves it. Afterwards you can copy the public key
              to your servers.
            </p>
          </div>
        ) : (
          <>
            <div className="field-cell">
              <label htmlFor="key-private" className="cell-label">
                Private key
              </label>
              <textarea
                id="key-private"
                className="cell-input cell-textarea mono"
                rows={6}
                spellCheck={false}
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                value={privateKey}
                onChange={(event) => setPrivateKey(event.target.value)}
              />
              <div className="file-row">
                <input ref={fileInputRef} type="file" hidden aria-label="Private key file" onChange={chooseKeyFile} />
                <Button size="small" onClick={() => fileInputRef.current?.click()}>
                  <Icon name="upload" size={16} />
                  Choose key file…
                </Button>
                <span className="hint">Or paste the key above.</span>
              </div>
            </div>
            <div className="field-cell">
              <label htmlFor="key-passphrase" className="cell-label">
                Key passphrase (if it has one)
              </label>
              <input
                id="key-passphrase"
                className="cell-input mono"
                type="password"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
              />
            </div>
          </>
        )}
      </FieldCard>
    </form>
  );
}

