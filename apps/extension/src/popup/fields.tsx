// The editor's inputs: rows of one card, each with its label above, as in the desktop app.
import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";

import { Button, IconButton } from "../ui";
import type { IndexEntry } from "./ipc";

type CellProps = Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "id" | "onChange" | "value"> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  mono?: boolean;
  /** The large text of an item's name. */
  heading?: boolean;
  hint?: string;
  error?: string;
  /** Buttons after the input. */
  children?: ReactNode;
};

export function TextCell({ label, value, onChange, mono = false, heading = false, hint, error, children, ...rest }: CellProps) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="mv-cell">
      <label htmlFor={id}>{label}</label>
      <div className="mv-cell-row">
        <input
          id={id}
          className={`mv-cell-input${mono ? " mono" : ""}${heading ? " is-heading" : ""}`}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? `${id}-note` : undefined}
          {...rest}
        />
        {children}
      </div>
      {note ? (
        <p id={`${id}-note`} className={`mv-note${error ? " mv-note-error" : ""}`} role={error ? "alert" : undefined}>
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** A cell for a secret: masked until shown. */
export function SecretCell({ noun, children, ...props }: Omit<CellProps, "type"> & { noun: string }) {
  const [shown, setShown] = useState(false);
  return (
    <TextCell {...props} mono type={shown ? "text" : "password"}>
      <IconButton
        icon={shown ? "eyeOff" : "eye"}
        label={`${shown ? "Hide" : "Show"} ${noun}`}
        aria-pressed={shown}
        onClick={() => setShown((current) => !current)}
      />
      {children}
    </TextCell>
  );
}

type AreaProps = { label: string; value: string; onChange: (value: string) => void; rows: number; placeholder?: string; mono?: boolean };

export function AreaCell({ label, value, onChange, rows, placeholder, mono = false }: AreaProps) {
  const id = useId();
  return (
    <div className="mv-cell">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className={`mv-cell-input${mono ? " mono" : ""}`}
        rows={rows}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export function FolderCell({ folders, value, onChange }: { folders: IndexEntry[]; value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="mv-cell">
      <label htmlFor={id}>Folder</label>
      <select id={id} className="mv-cell-input" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">No folder</option>
        {folders.map((folder) => (
          <option key={folder.id} value={folder.id}>
            {folder.name}
          </option>
        ))}
      </select>
    </div>
  );
}

type WebsitesProps = {
  urls: string[];
  onChange: (urls: string[]) => void;
  /** The open page, offered while it is not in the list. */
  suggestion: { url: string; name: string } | null;
};

/** One line per website. There is always at least one to type in; blank ones are not saved. */
export function WebsitesCell({ urls, onChange, suggestion }: WebsitesProps) {
  const id = useId();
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
    <div className="mv-cell is-list" role="group" aria-labelledby={id}>
      <span id={id} className="mv-cell-label">
        Websites
      </span>
      {urls.map((url, index) => (
        <div key={index} className="mv-siteline">
          <input
            ref={(element) => {
              lines.current[index] = element;
            }}
            className="mv-cell-input mono"
            aria-label={`Website ${index + 1}`}
            placeholder="https://example.com"
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            value={url}
            onChange={(event) => onChange(urls.map((old, position) => (position === index ? event.target.value : old)))}
          />
          {urls.length > 1 || url.length > 0 ? (
            <IconButton icon="close" label={`Remove website ${index + 1}`} onClick={() => remove(index)} />
          ) : null}
        </div>
      ))}
      <div className="mv-addsite">
        <Button
          variant="ghost"
          compact
          icon="plus"
          onClick={() => {
            onChange([...urls, ""]);
            setFocus({ line: urls.length });
          }}
        >
          Add website
        </Button>
        {suggestion ? (
          // Into the first blank line, or a new one when there is none.
          <Button
            variant="ghost"
            compact
            icon="plus"
            onClick={() => {
              const blank = urls.findIndex((url) => url.trim() === "");
              onChange(blank === -1 ? [...urls, suggestion.url] : urls.map((url, index) => (index === blank ? suggestion.url : url)));
            }}
          >
            {suggestion.name}
          </Button>
        ) : null}
      </div>
      <p className="mv-note">MyVault offers this login on every website in the list.</p>
    </div>
  );
}
