import { useState, type KeyboardEvent, type ReactNode } from "react";

import { Icon } from "./Icon";

type Props = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  autoFocus?: boolean;
  large?: boolean;
  /** The icon at the start of the input. */
  icon?: "key" | "lock";
  placeholder?: string;
  /** A small action on the label's row, such as a recovery link. */
  labelAction?: ReactNode;
};

/** A password input with a show/hide button and a Caps Lock warning. */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  autoFocus,
  large = false,
  icon = "key",
  placeholder,
  labelAction,
}: Props) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  function readCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState?.("CapsLock") ?? false);
  }

  const toggleLabel = visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`;

  return (
    <div className="field">
      <div className="field-label-row">
        <label htmlFor={id}>{label}</label>
        {labelAction}
      </div>
      <div className={`input-group${large ? " input-group-large" : ""}`}>
        <Icon name={icon} />
        <input
          id={id}
          className="mono"
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          spellCheck={false}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={readCapsLock}
          onKeyUp={readCapsLock}
          onBlur={() => setCapsLock(false)}
        />
        <button
          type="button"
          className="icon-btn"
          aria-pressed={visible}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => setVisible((current) => !current)}
        >
          <Icon name={visible ? "eyeOff" : "eye"} />
        </button>
      </div>
      {capsLock && (
        <p className="caps-warning" role="status">
          <Icon name="capsLock" size={14} />
          Caps Lock is on
        </p>
      )}
    </div>
  );
}
