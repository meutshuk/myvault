import type { ReactNode } from "react";

/** The values the Rust core can put on the clipboard for an item. */
export type CopyField =
  | "username"
  | "password"
  | "content"
  | "notes"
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
  notes: "Note",
  public_key: "Public key",
  cardholder_name: "Cardholder name",
  number: "Card number",
  code: "Security code",
  pin: "PIN",
  totp: "One-time code",
  connect_command: "SSH command",
};

/** The label inside a sentence: "password", but still "PIN" and "SSH command". */
export function fieldNoun(field: CopyField): string {
  return COPY_LABEL[field].replace(/^[A-Z](?=[a-z])/, (first) => first.toLowerCase());
}

/** Makes the copy button beside one field, such as `copy("password")`. */
export type CopyButtonFor = (field: CopyField) => ReactNode;
