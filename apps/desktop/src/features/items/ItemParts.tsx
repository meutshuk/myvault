import type { ReactNode } from "react";

import { Icon } from "../../components/Icon";
import type { FolderEntry } from "../../lib/ipc";
import "./parts.css";

/** The star in an editor bar or an item's header. Filled when the item is a favorite. */
export function FavoriteButton({ favorite, onToggle, disabled = false }: { favorite: boolean; onToggle: () => void; disabled?: boolean }) {
  const label = favorite ? "Remove from favorites" : "Add to favorites";
  return (
    <button
      type="button"
      className={`btn btn-icon${favorite ? " is-favorite" : ""}`}
      aria-pressed={favorite}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onToggle}
    >
      <Icon name={favorite ? "starFill" : "star"} />
    </button>
  );
}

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
  onCancel: () => void;
  submitLabel: string;
  busy: boolean;
  favorite: boolean;
  onToggleFavorite: () => void;
};

/** Top row of an editor: Cancel on the left; favourite and save on the right. */
export function EditorBar({ onCancel, submitLabel, busy, favorite, onToggleFavorite }: EditorBarProps) {
  return (
    <div className="editor-bar">
      <button type="button" className="btn btn-small" onClick={onCancel}>
        <Icon name="close" size={16} />
        Cancel
      </button>
      <div className="editor-bar-end">
        <FavoriteButton favorite={favorite} onToggle={onToggleFavorite} />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Icon name="check" />
          {submitLabel}
        </button>
      </div>
    </div>
  );
}

type TitleCardProps = {
  id: string;
  /** The item type in the label, such as "Login". */
  kind: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
};

export function TitleCard({ id, kind, value, onChange, autoFocus = false }: TitleCardProps) {
  return (
    <FieldCard>
      <div className="field-cell">
        <label htmlFor={id} className="cell-label">
          Title ({kind})
        </label>
        <input
          id={id}
          className="cell-input cell-input-title"
          value={value}
          autoFocus={autoFocus}
          placeholder={`Untitled ${kind.toLowerCase()}`}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </FieldCard>
  );
}

type FolderCardProps = {
  folders: FolderEntry[];
  /** The folder the item is in, or null for none. */
  value: string | null;
  onChange: (folderId: string | null) => void;
};

/** Picks the folder an item is filed in. A folder that no longer exists reads as "No folder". */
export function FolderCard({ folders, value, onChange }: FolderCardProps) {
  const known = value !== null && folders.some((folder) => folder.id === value);
  return (
    <FieldCard>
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
    </FieldCard>
  );
}

/** Attachments are not in the vault yet; the card shows where they will go. */
export function AttachmentsCard() {
  return (
    <section className="card cell-stack is-soon" aria-label="Attachments, coming soon">
      <div className="cell-head">
        <span className="cell-head-title">
          <Icon name="attach" />
          Attachments
        </span>
        <span className="soon">Soon</span>
      </div>
      <p className="hint">Files you attach will be encrypted with the rest of the item.</p>
    </section>
  );
}

type NoteCardProps = {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
};

export function NoteCard({ id, label = "Note", value, onChange, placeholder = "Add context or rotation notes…" }: NoteCardProps) {
  return (
    <FieldCard>
      <div className="field-cell">
        <label htmlFor={id} className="cell-label">
          {label}
        </label>
        <textarea
          id={id}
          className="cell-input cell-textarea"
          rows={2}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </FieldCard>
  );
}
