import { useState, type KeyboardEvent, type ReactNode } from "react";

import { IconButton } from "./Button";
import { TextField } from "./TextField";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password" | "off";
  autoFocus?: boolean;
  placeholder?: string;
  icon?: "key" | "lock";
  labelAction?: ReactNode;
  error?: string;
  hint?: string;
  inputMode?: "numeric" | "text";
};

/** A masked input with a show/hide button and a Caps Lock warning. */
export function SecretField({ label, icon = "key", error, hint, ...rest }: Props) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  function readCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState?.("CapsLock") ?? false);
  }

  return (
    <TextField
      {...rest}
      label={label}
      icon={icon}
      type={visible ? "text" : "password"}
      mono
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      onKeyDown={readCapsLock}
      onKeyUp={readCapsLock}
      error={error}
      hint={error ? undefined : capsLock ? "Caps Lock is on" : hint}
      trailing={
        <IconButton
          icon={visible ? "eyeOff" : "eye"}
          label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible((current) => !current)}
        />
      }
    />
  );
}
