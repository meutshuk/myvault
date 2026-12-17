import { useState, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { api, toMessage, type FolderEntry, type ItemPayload, type PasswordOptions } from "../../lib/ipc";
import { AttachmentsCard } from "./AttachmentsCard";
import { EditorBar, FieldCard, FolderCard, NoteCard, TitleCard } from "./ItemParts";
import "./editor.css";

type Props = {
  id: string | null;
  item: ItemPayload | null;
  initialType?: "login" | "note";
  folders?: FolderEntry[];
  onSave: (id: string | null, payload: ItemPayload) => Promise<void>;
  onCancel: () => void;
};

const DEFAULT_OPTIONS: PasswordOptions = {
  length: 20,
  uppercase: true,
  lowercase: true,
  digits: true,
  symbols: true,
};

const CHARACTER_SETS: { key: keyof Omit<PasswordOptions, "length">; label: string }[] = [
  { key: "uppercase", label: "A–Z" },
  { key: "lowercase", label: "a–z" },
  { key: "digits", label: "0–9" },
  { key: "symbols", label: "Symbols" },
];

type GeneratorProps = {
  options: PasswordOptions;
  onChange: (options: PasswordOptions) => void;
};

function GeneratorOptions({ options, onChange }: GeneratorProps) {
  const enabledSets = CHARACTER_SETS.filter((set) => options[set.key]).length;
  return (
    <fieldset className="generator">
      <legend className="visually-hidden">Password generator options</legend>
      <div className="generator-length">
        <label htmlFor="generator-length">Length</label>
        <input
          id="generator-length"
          type="range"
          min={8}
          max={64}
          value={options.length}
          onChange={(event) => onChange({ ...options, length: Number(event.target.value) })}
        />
        <output htmlFor="generator-length" className="mono">
          {options.length}
        </output>
      </div>
      <div className="generator-sets">
        {CHARACTER_SETS.map((set) => (
          <label key={set.key} className="checkbox">
            <input
              type="checkbox"
              checked={options[set.key]}
              // Keep at least one character set switched on.
              disabled={options[set.key] && enabledSets === 1}
              onChange={(event) => onChange({ ...options, [set.key]: event.target.checked })}
            />
            <span>{set.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What the Rust core says when a one-time code secret cannot be used. */
const INVALID_TOTP = "invalid 2FA secret";

export function ItemEditor({ id, item, initialType = "login", folders = [], onSave, onCancel }: Props) {
  const editing = item !== null;
  const type: "login" | "note" = item && (item.type === "login" || item.type === "note") ? item.type : initialType;
  const [name, setName] = useState(item?.name ?? "");
  const [favorite, setFavorite] = useState(item?.favorite ?? false);
  const [folderId, setFolderId] = useState<string | null>(item?.folder_id ?? null);
  const [username, setUsername] = useState(item?.type === "login" ? item.username : "");
  const [password, setPassword] = useState(item?.type === "login" ? item.password : "");
  const [showPassword, setShowPassword] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [options, setOptions] = useState<PasswordOptions>(DEFAULT_OPTIONS);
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

  const kind = type === "login" ? "Login" : "Secure note";
  const noun = kind.toLowerCase();

  function buildPayload(): ItemPayload {
    const meta = { favorite, folder_id: folderId };
    if (type === "note") {
      return { type: "note", name: name.trim(), content, ...meta };
    }
    return {
      type: "login",
      ...meta,
      name: name.trim(),
      username,
      password,
      urls: urls.map((entry) => entry.trim()).filter((entry) => entry.length > 0),
      notes,
      totp: totp.trim(),
    };
  }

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

  function setUrl(index: number, value: string) {
    setUrls((current) => current.map((entry, position) => (position === index ? value : entry)));
  }

  function removeUrl(index: number) {
    setUrls((current) => {
      const next = current.filter((_, position) => position !== index);
      return next.length > 0 ? next : [""];
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError("Give this item a title.");
      return;
    }
    setBusy(true);
    setError(null);
    setTotpError(null);
    try {
      await onSave(editing ? id : null, buildPayload());
    } catch (err) {
      const message = toMessage(err);
      if (message === INVALID_TOTP) {
        setTotpError("That isn’t a usable 2FA secret. Paste the secret key from the website, or its otpauth:// link.");
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pane editor" onSubmit={submit}>
      <h1 className="visually-hidden">{editing ? `Edit ${noun}` : `New ${noun}`}</h1>
      <EditorBar
        onCancel={onCancel}
        submitLabel={editing ? "Save changes" : `Create ${noun}`}
        busy={busy}
        favorite={favorite}
        onToggleFavorite={() => setFavorite((current) => !current)}
      />
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      <TitleCard id="item-name" kind={kind} value={name} onChange={setName} autoFocus />
      <FolderCard folders={folders} value={folderId} onChange={setFolderId} />

      {type === "login" ? (
        <>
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
              <div className="field-cell-row">
                <div className="field-cell-main">
                  <label htmlFor="item-password" className="cell-label">
                    Password
                  </label>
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
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  title={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((value) => !value)}
                >
                  <Icon name={showPassword ? "eyeOff" : "eye"} />
                </button>
                <button
                  type="button"
                  className="round-btn"
                  aria-expanded={generatorOpen}
                  aria-label="Generate password"
                  title="Generate password"
                  onClick={() => {
                    setGeneratorOpen(true);
                    void generate(options);
                  }}
                >
                  <Icon name="generate" />
                </button>
              </div>
              {generatorOpen && <GeneratorOptions options={options} onChange={changeOptions} />}
            </div>
            <div className="field-cell">
              <div className="field-cell-row">
                <div className="field-cell-main">
                  <label htmlFor="item-totp" className="cell-label">
                    2FA secret key or otpauth:// link
                  </label>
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
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-pressed={showTotp}
                  aria-label={showTotp ? "Hide 2FA secret" : "Show 2FA secret"}
                  title={showTotp ? "Hide 2FA secret" : "Show 2FA secret"}
                  onClick={() => setShowTotp((value) => !value)}
                >
                  <Icon name={showTotp ? "eyeOff" : "eye"} />
                </button>
              </div>
              {totpError && (
                <p id="item-totp-error" className="error-text" role="alert">
                  {totpError}
                </p>
              )}
            </div>
          </FieldCard>

          <FieldCard>
            <div className="cell-stack">
              <span className="cell-label" id="item-urls-label">
                Websites
              </span>
              <div className="website-rows" role="group" aria-labelledby="item-urls-label">
                {urls.map((url, index) => (
                  <div key={index} className="website-row">
                    <input
                      className="cell-input mono"
                      aria-label={`Website ${index + 1}`}
                      placeholder="https://example.com"
                      spellCheck={false}
                      value={url}
                      onChange={(event) => setUrl(index, event.target.value)}
                    />
                    {(urls.length > 1 || url.length > 0) && (
                      <button
                        type="button"
                        className="icon-btn is-small"
                        aria-label={`Remove website ${index + 1}`}
                        title="Remove website"
                        onClick={() => removeUrl(index)}
                      >
                        <Icon name="close" size={16} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <button type="button" className="btn-link" onClick={() => setUrls((current) => [...current, ""])}>
                <Icon name="plus" size={16} />
                Add website
              </button>
            </div>
          </FieldCard>

          <NoteCard id="item-notes" value={notes} onChange={setNotes} />
        </>
      ) : (
        <FieldCard>
          <div className="field-cell">
            <label htmlFor="item-content" className="cell-label">
              Encrypted note content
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
        </FieldCard>
      )}

      <AttachmentsCard itemId={id} mode="view" />
    </form>
  );
}
