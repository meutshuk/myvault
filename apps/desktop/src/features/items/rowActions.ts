import type { IconName } from "../../components/Icon";
import type { ItemIndexEntry } from "../../lib/ipc";
import type { CopyItemField } from "./useCopyField";

export type RowAction = { icon: IconName; label: string; run: () => void };

type Handlers = {
  copy: CopyItemField;
  /** Left out where there is no terminal. */
  connect?: (id: string) => void;
};

/**
 * What can be done with an item straight from its row. `onlyOne` keeps the most useful one, for
 * rows too narrow for more.
 */
export function rowActions(item: ItemIndexEntry, { copy, connect }: Handlers, onlyOne = false): RowAction[] {
  const { id, name } = item;
  switch (item.item_type) {
    case "login": {
      const password: RowAction = { icon: "key", label: `Copy password of ${name}`, run: () => copy(id, "password") };
      if (onlyOne) return [password];
      const actions = [password];
      if (item.username) {
        actions.unshift({ icon: "user", label: `Copy username of ${name}`, run: () => copy(id, "username") });
      }
      if (item.has_totp) {
        actions.push({ icon: "history", label: `Copy one-time code of ${name}`, run: () => copy(id, "totp") });
      }
      return actions;
    }
    case "card":
      return [{ icon: "copy", label: `Copy card number of ${name}`, run: () => copy(id, "number") }];
    case "note":
      return [{ icon: "copy", label: `Copy note ${name}`, run: () => copy(id, "content") }];
    case "ssh_key":
      return [{ icon: "copy", label: `Copy public key of ${name}`, run: () => copy(id, "public_key") }];
    case "ssh_host":
      return connect ? [{ icon: "terminal", label: `Connect to ${name}`, run: () => connect(id) }] : [];
  }
}
