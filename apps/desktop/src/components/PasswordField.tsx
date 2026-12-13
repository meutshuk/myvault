import { useState, type KeyboardEvent } from "react";

import { Icon } from "./Icon";

type Props = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  autoFocus?: boolean;
  large?: boolean;
};

/** A password input with Show/Hide and a Caps Lock warning. */
export function PasswordField({ id, label, value, onChange, autoComplete, autoFocus, large = false }: Props) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  function readCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState?.("CapsLock") ?? false);
  }

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className={`input-group${large ? " input-group-large" : ""}`}>
        <input
          id={id}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={readCapsLock}
          onKeyUp={readCapsLock}
          onBlur={() => setCapsLock(false)}
        />
        <button
          type="button"
          className="btn btn-quiet"
          aria-pressed={visible}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          onClick={() => setVisible((current) => !current)}
        >
          <Icon name={visible ? "eyeOff" : "eye"} size={14} />
          {visible ? "Hide" : "Show"}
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
