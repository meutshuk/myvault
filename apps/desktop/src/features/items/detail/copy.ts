import type { ReactNode } from "react";

/** The values the Rust core can put on the clipboard for an item. */
export type CopyField =
  | "username"
  | "password"
  | "content"
  | "public_key"
  | "cardholder_name"
  | "number"
  | "code"
  | "pin"
  | "totp"
  | "connect_command";

export const COPY_LABEL: Record<CopyField, string> = {
  username: "Username",
  password: "Password",
  content: "Note",
  public_key: "Public key",
  cardholder_name: "Cardholder name",
  number: "Card number",
  code: "Security code",
  pin: "PIN",
  totp: "One-time code",
  connect_command: "Connect command",
};

/** What a section of the detail view needs to offer copying; the item view owns the state. */
export type CopyControls = {
  /** The field that was copied a moment ago, so its button can show a tick. */
  active: CopyField | null;
  copy: (field: CopyField) => void;
  /** A copy button for one field, such as `button("password", "password")`. */
  button: (field: CopyField, label: string) => ReactNode;
};
