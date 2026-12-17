import type { ComponentProps, ReactNode } from "react";

type FieldProps = {
  label: ReactNode;
  /** The id of the control inside, so the label names it. */
  htmlFor: string;
  hint?: ReactNode;
  hintId?: string;
  children: ReactNode;
};

/** A label above a control. Use it when the control needs its own wrapper (an icon, code cells). */
export function Field({ label, htmlFor, hint, hintId, children }: FieldProps) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && (
        <p className="hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}

type TextFieldProps = Omit<ComponentProps<"input">, "className"> & {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
};

/** A labelled text box. The label, the id and the hint are wired together here once. */
export function TextField({ id, label, hint, ...input }: TextFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <Field label={label} htmlFor={id} hint={hint} hintId={hintId}>
      <input id={id} className="input" aria-describedby={hintId} {...input} />
    </Field>
  );
}
