import { useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { api, toMessage, type FolderEntry, type ItemPayload, type SshKeyItem } from "../../lib/ipc";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { Segmented } from "../../components/Segmented";
import { useReportUnsaved } from "../../lib/unsaved";
import { EditorBar, FieldCard, FolderField, NameCard, NoteField } from "../../components/ItemParts";
import "./ssh-forms.css";

type Props = {
  id: string | null;
  item: SshKeyItem | null;
  folders?: FolderEntry[];
  /** A new key is stored as soon as it is made, so there is nothing left to save. */
  onCreated: (id: string, name: string) => Promise<void> | void;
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

  /** The key is created in the Rust core, so its folder is set afterwards. */
  async function create() {
    const summary =
      mode === "generate"
        ? await api.sshKeyGenerate(name.trim(), keyType)
        : await api.sshKeyImport(name.trim(), privateKey, passphrase);
    try {
      if (folderId) await api.itemSetFolder(summary.id, folderId);
    } catch {
      // The key exists; its folder can be set again by editing it.
    }
    await onCreated(summary.id, name.trim());
  }

  async function save(): Promise<boolean> {
    if (name.trim().length === 0) {
      setError("Give this key a name.");
      return false;
    }
    if (!item && mode === "import" && privateKey.trim().length === 0) {
      setError("Paste a private key or choose a key file to import.");
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      if (item) await onSave(id, { ...item, name: name.trim(), passphrase, notes, folder_id: folderId });
      else await create();
      return true;
    } catch (err) {
      setError(toMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  useReportUnsaved([name, folderId, privateKey, passphrase, notes], name, save);

  function submit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  if (editing) {
    const algorithm = item.public_key.trim().split(/\s+/)[0] || "Unknown";
    return (
      <form className="pane editor" onSubmit={submit}>
        <EditorBar title="Edit SSH key" onCancel={onCancel} busy={busy} />
        {error && <ErrorText>{error}</ErrorText>}

        <NameCard id="key-name" value={name} onChange={setName} />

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
          <NoteField id="key-notes" value={notes} onChange={setNotes} />
          <FolderField folders={folders} value={folderId} onChange={setFolderId} />
        </FieldCard>
      </form>
    );
  }

  return (
    <form className="pane editor" onSubmit={submit}>
      <EditorBar
        title="New SSH key"
        onCancel={onCancel}
        submitLabel={mode === "generate" ? "Generate key" : "Import key"}
        busy={busy}
      />
      {error && <ErrorText>{error}</ErrorText>}

      <NameCard id="key-name" value={name} onChange={setName} autoFocus />

      <FieldCard>
        <div className="field-cell">
          <span className="cell-label" id="key-source-label">
            Key source
          </span>
          <Segmented
            labelledBy="key-source-label"
            value={mode}
            onChange={setMode}
            options={[
              { value: "generate", label: "Generate a new key" },
              { value: "import", label: "Import a key" },
            ]}
          />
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
        <FolderField folders={folders} value={folderId} onChange={setFolderId} />
      </FieldCard>
    </form>
  );
}

