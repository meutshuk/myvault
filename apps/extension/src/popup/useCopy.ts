import { useCallback } from "react";

import { useSay, type RowAction } from "../ui";
import { copyText } from "./clipboard";
import { send, type IndexEntry } from "./ipc";

/** The parts of an item a row can copy, and what each is called. */
const FIELDS = {
  username: "Username",
  password: "Password",
  number: "Card number",
  content: "Note",
  public_key: "Public key",
} as const;

type Field = keyof typeof FIELDS;

/** Copies text and says so. */
export function useCopyValue(): (what: string, value: string) => Promise<void> {
  const say = useSay();
  return useCallback(
    async (what, value) => {
      say((await copyText(value)) ? `${what} copied.` : `Couldn’t copy the ${what.toLowerCase()}.`);
    },
    [say],
  );
}

/** Copies one part of an item that is not open. The list holds no secrets, so it is asked for now. */
export function useCopyField(): (id: string, field: Field) => Promise<void> {
  const say = useSay();
  const copy = useCopyValue();
  return useCallback(
    async (id, field) => {
      const noun = FIELDS[field].toLowerCase();
      const item = await send<Partial<Record<Field, string>>>({ type: "view", id }).catch(() => null);
      if (!item) return say(`Couldn’t copy the ${noun}.`);
      const value = item[field];
      if (!value) return say(`There is no ${noun} saved to copy.`);
      await copy(FIELDS[field], value);
    },
    [say, copy],
  );
}

/** What can be done with an item straight from its row. */
export function rowActions({ id, name, item_type, username }: IndexEntry, copy: ReturnType<typeof useCopyField>): RowAction[] {
  switch (item_type) {
    case "login": {
      const password: RowAction = { icon: "key", label: `Copy password of ${name}`, run: () => void copy(id, "password") };
      if (!username) return [password];
      return [{ icon: "user", label: `Copy username of ${name}`, run: () => void copy(id, "username") }, password];
    }
    case "card":
      return [{ icon: "copy", label: `Copy card number of ${name}`, run: () => void copy(id, "number") }];
    case "note":
      return [{ icon: "copy", label: `Copy note ${name}`, run: () => void copy(id, "content") }];
    case "ssh_key":
      return [{ icon: "copy", label: `Copy public key of ${name}`, run: () => void copy(id, "public_key") }];
    default:
      return [];
  }
}
