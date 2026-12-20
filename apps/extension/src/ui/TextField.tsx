import { useId, type InputHTMLAttributes, type ReactNode } from "react";

import { Icon, type IconName } from "./Icon";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "id" | "onChange" | "value"> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** An icon at the start of the input. */
  icon?: IconName;
  /** Something at the end: a button, a badge. */
  trailing?: ReactNode;
  /** A small action next to the label, such as "Generate". */
  labelAction?: ReactNode;
  hint?: string;
  error?: string;
  mono?: boolean;
};

export function TextField({ label, value, onChange, icon, trailing, labelAction, hint, error, mono, ...rest }: Props) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className="mv-field">
      <div className="mv-field-label">
        <label htmlFor={id}>{label}</label>
        {labelAction}
      </div>
      <div className={`mv-input-wrap${error ? " has-error" : ""}`}>
        {icon ? <Icon name={icon} size={16} className="mv-input-icon" /> : null}
        <input
          id={id}
          className={`mv-input${mono ? " mono" : ""}`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? noteId : undefined}
          {...rest}
        />
        {trailing}
      </div>
      {note ? (
        <p id={noteId} className={error ? "mv-note mv-note-error" : "mv-note"} role={error ? "alert" : undefined}>
          {note}
        </p>
      ) : null}
    </div>
  );
}
