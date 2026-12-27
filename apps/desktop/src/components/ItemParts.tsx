import type { ReactNode } from "react";

import type { FolderEntry } from "../lib/ipc";
import { Button } from "./Button";
import "./item-parts.css";

/** A white card whose rows are split by hairlines. */
export function FieldCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`card field-card${className ? ` ${className}` : ""}`}>{children}</div>;
}

type ValueRowProps = {
  label: string;
  children: ReactNode;
  mono?: boolean;
  /** Icon buttons on the right, such as copy and show. */
  actions?: ReactNode;
  /** Long values like keys sit at the top next to their buttons. */
  alignTop?: boolean;
};

/** One read-only value in a detail card: label above, value below, actions on the right. */
export function ValueRow({ label, children, mono = false, actions, alignTop = false }: ValueRowProps) {
  return (
    <div className={`value-row${alignTop ? " is-top" : ""}`}>
      <div className="value-main">
        <span className="cell-label">{label}</span>
        <div className={`value-text${mono ? " mono" : ""}`}>{children}</div>
      </div>
      {actions && <div className="value-actions">{actions}</div>}
    </div>
  );
}

type EditorBarProps = {
  /** What is being made or changed, such as "Edit login". It is the screen's heading. */
  title: string;
  onCancel: () => void;
  submitLabel?: string;
  busy: boolean;
};

/** Top row of an editor, always in reach: Cancel, what is being edited, and Save. */
export function EditorBar({ title, onCancel, submitLabel = "Save", busy }: EditorBarProps) {
  return (
    <div className="editor-bar">
      <Button size="small" onClick={onCancel}>
        Cancel
      </Button>
      <h1 className="editor-bar-title">{title}</h1>
      <Button variant="primary" size="small" type="submit" disabled={busy}>
        {submitLabel}
      </Button>
    </div>
  );
}

type NameCardProps = {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
};

export function NameCard({ id, value, onChange, autoFocus = false }: NameCardProps) {
  return (
    <FieldCard>
      <div className="field-cell">
        <label htmlFor={id} className="cell-label">
          Name
        </label>
        <input
          id={id}
          className="cell-input cell-input-title"
          value={value}
          autoFocus={autoFocus}
          autoComplete="off"
          placeholder="Give it a name"
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </FieldCard>
  );
}

type FolderFieldProps = {
  folders: FolderEntry[];
  /** The folder the item is in, or null for none. */
  value: string | null;
  onChange: (folderId: string | null) => void;
};

/** Picks the folder an item is filed in. A folder that no longer exists reads as "No folder". */
export function FolderField({ folders, value, onChange }: FolderFieldProps) {
  const known = value !== null && folders.some((folder) => folder.id === value);
  return (
    <div className="field-cell">
      <label htmlFor="item-folder" className="cell-label">
        Folder
      </label>
      <select
        id="item-folder"
        className="cell-input cell-select"
        value={known ? value : ""}
        onChange={(event) => onChange(event.target.value || null)}
      >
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

type NoteFieldProps = {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
};

export function NoteField({ id, value, onChange, placeholder = "Anything else to remember" }: NoteFieldProps) {
  return (
    <div className="field-cell">
      <label htmlFor={id} className="cell-label">
        Note
      </label>
      <textarea
        id={id}
        className="cell-input cell-textarea"
        rows={3}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
