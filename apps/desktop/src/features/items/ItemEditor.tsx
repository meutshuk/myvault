import { useEffect, useRef, useState, type FormEvent } from "react";

import { Button, IconButton } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { GeneratorOptions } from "../../components/GeneratorOptions";
import { Icon } from "../../components/Icon";
import { EditorBar, FieldCard, FolderField, NameCard, NoteField } from "../../components/ItemParts";
import { api, toMessage, type FolderEntry, type ItemPayload, type PasswordOptions } from "../../lib/ipc";
import { DEFAULT_PASSWORD_OPTIONS } from "../../lib/passwordOptions";
import { useReportUnsaved } from "../../lib/unsaved";
import { AttachmentsCard } from "./AttachmentsCard";
import "./editor.css";

type Props = {
  id: string | null;
  item: ItemPayload | null;
  initialType?: "login" | "note";
  folders?: FolderEntry[];
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  onCancel: () => void;
};

/** What the Rust core says when a one-time code secret cannot be used. */
const INVALID_TOTP = "invalid 2FA secret";

export function ItemEditor({ id, item, initialType = "login", folders = [], onSave, onCancel }: Props) {
  const editing = item !== null;
  const type: "login" | "note" = item && (item.type === "login" || item.type === "note") ? item.type : initialType;
  const [name, setName] = useState(item?.name ?? "");
  const [folderId, setFolderId] = useState<string | null>(item?.folder_id ?? null);
  const [username, setUsername] = useState(item?.type === "login" ? item.username : "");
  const [password, setPassword] = useState(item?.type === "login" ? item.password : "");
  const [showPassword, setShowPassword] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [options, setOptions] = useState<PasswordOptions>(DEFAULT_PASSWORD_OPTIONS);
  const [urls, setUrls] = useState<string[]>(() => {
    const saved = item?.type === "login" ? item.urls : [];
    return saved.length > 0 ? saved : [""];
  });
  const [notes, setNotes] = useState(item?.type === "login" ? item.notes : "");
  const [totp, setTotp] = useState(item?.type === "login" ? (item.totp ?? "") : "");
  const [showTotp, setShowTotp] = useState(false);
  const [totpError, setTotpError] = useState<string | null>(null);
  const [content, setContent] = useState(item?.type === "note" ? item.content : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function buildPayload(): ItemPayload {
    const meta = { favorite: item?.favorite ?? false, folder_id: folderId };
    if (type === "note") {
      return { type: "note", name: name.trim(), content, ...meta };
    }
    return {
      type: "login",
      ...meta,
      name: name.trim(),
      username,
      password,
      urls: [...new Set(urls.map((entry) => entry.trim()).filter(Boolean))],
      notes,
      totp: totp.trim(),
    };
  }

  async function save(): Promise<boolean> {
    if (name.trim().length === 0) {
      setError("Give this item a name.");
      return false;
    }
    setBusy(true);
    setError(null);
    setTotpError(null);
    try {
      await onSave(editing ? id : null, buildPayload());
      return true;
    } catch (err) {
      const message = toMessage(err);
      if (message === INVALID_TOTP) {
        setTotpError("That isn’t a usable 2FA secret. Paste the secret key from the website, or its otpauth:// link.");
      } else {
        setError(message);
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  useReportUnsaved(buildPayload(), name, save);

  async function generate(next: PasswordOptions) {
    setError(null);
    try {
      setPassword(await api.generatePassword(next));
      setShowPassword(true);
    } catch (err) {
      setError(toMessage(err));
    }
  }

  function changeOptions(next: PasswordOptions) {
    setOptions(next);
    void generate(next);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  return (
    <form className="pane editor" onSubmit={submit}>
      <EditorBar
        title={`${editing ? "Edit" : "New"} ${type === "login" ? "login" : "secure note"}`}
        onCancel={onCancel}
        busy={busy}
      />
      {error && <ErrorText>{error}</ErrorText>}

      <NameCard id="item-name" value={name} onChange={setName} autoFocus={!editing} />

      {type === "login" ? (
        <FieldCard>
          <div className="field-cell">
            <label htmlFor="item-username" className="cell-label">
              Email or username
            </label>
            <input
              id="item-username"
              className="cell-input"
              autoComplete="off"
              spellCheck={false}
              placeholder="you@example.com"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className="field-cell">
            <label htmlFor="item-password" className="cell-label">
              Password
            </label>
            <div className="field-cell-row">
              <input
                id="item-password"
                className="cell-input mono"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                spellCheck={false}
                placeholder="Enter or generate a password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <IconButton
                icon={showPassword ? "eyeOff" : "eye"}
                label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((value) => !value)}
              />
              <Button
                size="small"
                aria-expanded={generatorOpen}
                aria-label="Generate password"
                onClick={() => {
                  setGeneratorOpen(true);
                  void generate(options);
                }}
              >
                <Icon name="generate" size={16} />
                Generate
              </Button>
            </div>
            {generatorOpen && <GeneratorOptions options={options} onChange={changeOptions} />}
          </div>
          <div className="field-cell">
            <label htmlFor="item-totp" className="cell-label">
              2FA secret key or otpauth:// link
            </label>
            <div className="field-cell-row">
              <input
                id="item-totp"
                className="cell-input mono"
                type={showTotp ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste the secret key or link"
                aria-invalid={totpError !== null}
                aria-describedby={totpError ? "item-totp-error" : undefined}
                value={totp}
                onChange={(event) => {
                  setTotp(event.target.value);
                  setTotpError(null);
                }}
              />
              <IconButton
                icon={showTotp ? "eyeOff" : "eye"}
                label={showTotp ? "Hide 2FA secret" : "Show 2FA secret"}
                aria-pressed={showTotp}
                onClick={() => setShowTotp((value) => !value)}
              />
            </div>
            {totpError && <ErrorText id="item-totp-error">{totpError}</ErrorText>}
          </div>
          <WebsiteLines urls={urls} onChange={setUrls} />
          <NoteField id="item-notes" value={notes} onChange={setNotes} />
          <FolderField folders={folders} value={folderId} onChange={setFolderId} />
        </FieldCard>
      ) : (
        <FieldCard>
          <div className="field-cell">
            <label htmlFor="item-content" className="cell-label">
              Note
            </label>
            <textarea
              id="item-content"
              className="cell-input cell-textarea mono"
              rows={10}
              placeholder="Write environment secrets, recovery codes or runbooks…"
              value={content}
              onChange={(event) => setContent(event.target.value)}
            />
          </div>
          <FolderField folders={folders} value={folderId} onChange={setFolderId} />
        </FieldCard>
      )}

      <AttachmentsCard itemId={id} mode="view" />
    </form>
  );
}

/** One line per website. There is always at least one to type in; blank ones are not saved. */
function WebsiteLines({ urls, onChange }: { urls: string[]; onChange: (urls: string[]) => void }) {
  const lines = useRef<(HTMLInputElement | null)[]>([]);
  /** The line to type in next, after one was added or removed. */
  const [focus, setFocus] = useState<{ line: number } | null>(null);

  useEffect(() => {
    if (focus) lines.current[focus.line]?.focus();
  }, [focus]);

  function remove(index: number) {
    const rest = urls.filter((_, position) => position !== index);
    onChange(rest.length > 0 ? rest : [""]);
    setFocus({ line: Math.max(0, index - 1) });
  }

  return (
    <div className="field-cell is-list" role="group" aria-labelledby="item-urls-label">
      <span className="cell-label" id="item-urls-label">
        Websites
      </span>
      {urls.map((url, index) => (
        <div key={index} className="website-line">
          <input
            ref={(element) => {
              lines.current[index] = element;
            }}
            className="cell-input mono"
            aria-label={`Website ${index + 1}`}
            placeholder="https://example.com"
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            value={url}
            onChange={(event) => onChange(urls.map((old, position) => (position === index ? event.target.value : old)))}
          />
          {(urls.length > 1 || url.length > 0) && (
            <IconButton icon="close" label={`Remove website ${index + 1}`} onClick={() => remove(index)} />
          )}
        </div>
      ))}
      <Button
        variant="quiet"
        size="small"
        className="website-add"
        onClick={() => {
          onChange([...urls, ""]);
          setFocus({ line: urls.length });
        }}
      >
        <Icon name="plus" size={16} />
        Add website
      </Button>
      <p className="hint">MyVault offers this login on every website in the list.</p>
    </div>
  );
}
