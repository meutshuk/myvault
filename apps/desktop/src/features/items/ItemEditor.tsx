import { useState, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { api, toMessage, type ItemPayload, type PasswordOptions } from "../../lib/ipc";
import "./editor.css";

type Props = {
  id: string | null;
  item: ItemPayload | null;
  initialType?: "login" | "note";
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

export function ItemEditor({ id, item, initialType = "login", onSave, onCancel }: Props) {
  const editing = item !== null;
  const type: "login" | "note" = item && (item.type === "login" || item.type === "note") ? item.type : initialType;
  const [name, setName] = useState(item?.name ?? "");
  const [username, setUsername] = useState(item?.type === "login" ? item.username : "");
  const [password, setPassword] = useState(item?.type === "login" ? item.password : "");
  const [showPassword, setShowPassword] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [options, setOptions] = useState<PasswordOptions>(DEFAULT_OPTIONS);
  const [urls, setUrls] = useState(item?.type === "login" ? item.urls.join("\n") : "");
  const [notes, setNotes] = useState(item?.type === "login" ? item.notes : "");
  const [content, setContent] = useState(item?.type === "note" ? item.content : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const noun = type === "login" ? "login" : "secure note";

  function buildPayload(): ItemPayload {
    if (type === "note") {
      return { type: "note", name: name.trim(), content };
    }
    return {
      type: "login",
      name: name.trim(),
      username,
      password,
      urls: urls
        .split(/[\n,]/)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
      notes,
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError("Give this item a name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(editing ? id : null, buildPayload());
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="editor" onSubmit={submit}>
      <h1 className="page-title">{editing ? `Edit ${noun}` : `New ${noun}`}</h1>

      <div className="field">
        <label htmlFor="item-name">Name</label>
        <input id="item-name" className="input" value={name} autoFocus onChange={(event) => setName(event.target.value)} />
      </div>

      {type === "login" ? (
        <>
          <div className="field">
            <label htmlFor="item-username">Username</label>
            <input
              id="item-username"
              className="input mono"
              autoComplete="off"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="item-password">Password</label>
            <div className="input-group">
              <input
                id="item-password"
                className="mono"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                spellCheck={false}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                type="button"
                className="btn btn-quiet"
                aria-pressed={showPassword}
                onClick={() => setShowPassword((value) => !value)}
              >
                <Icon name={showPassword ? "eyeOff" : "eye"} size={14} />
                {showPassword ? "Hide" : "Show"}
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                aria-expanded={generatorOpen}
                onClick={() => {
                  setGeneratorOpen(true);
                  void generate(options);
                }}
              >
                <Icon name="generate" size={14} />
                Generate
              </button>
            </div>
            {generatorOpen && <GeneratorOptions options={options} onChange={changeOptions} />}
          </div>

          <div className="field">
            <label htmlFor="item-urls">Websites</label>
            <textarea
              id="item-urls"
              className="textarea"
              rows={2}
              value={urls}
              placeholder="One address per line"
              onChange={(event) => setUrls(event.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="item-notes">Notes</label>
            <textarea
              id="item-notes"
              className="textarea textarea-prose"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </>
      ) : (
        <div className="field">
          <label htmlFor="item-content">Note</label>
          <textarea
            id="item-content"
            className="textarea textarea-prose"
            rows={10}
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
        </div>
      )}

      {error && <p className="error-text">{error}</p>}

      <div className="form-actions editor-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {editing ? "Save changes" : `Save ${noun}`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
