import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useSay, type Confirmation } from "../ui";
import { send, type IndexEntry, type TrashEntry } from "./ipc";
import { joinNames } from "./items";

type Options = {
  /** The vault changed: load the list again. */
  onChanged: () => void;
  /** The item is in the trash, so a screen that shows it has to close. */
  onTrashed: () => void;
  /** The person took it back with Undo. */
  onUndone: (id: string) => void;
};

/** Moving items to the trash and back, and deleting them for good. */
export function useTrash(options: Options) {
  const say = useSay();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const put = useCallback(
    async (item: IndexEntry) => {
      await send({ type: "trash", id: item.id }).catch(() => {
        throw new Error(`Couldn’t move ${item.name} to the trash. Try again.`);
      });
      latest.current.onTrashed();
      latest.current.onChanged();
      say(`${item.name} moved to Trash.`, () => {
        send({ type: "restore", id: item.id })
          .then(() => {
            latest.current.onChanged();
            latest.current.onUndone(item.id);
          })
          .catch(() => say(`Couldn’t restore ${item.name}.`));
      });
    },
    [say],
  );

  /** Asks first only when SSH hosts stop working without the item. */
  const moveToTrash = useCallback(
    async (item: IndexEntry) => {
      try {
        const kind = item.item_type === "ssh_key" ? "key" : item.item_type === "login" ? "login" : null;
        const hosts = kind ? await send<string[]>({ type: "used_by", id: item.id }) : [];
        if (hosts.length === 0) return await put(item);
        setConfirmation({
          title: `Move ${item.name} to the trash?`,
          text: `Used by ${joinNames(hosts)}. ${hosts.length === 1 ? "It" : "They"} can’t connect while this ${kind} is in the trash.`,
          action: "Move to trash",
          tone: "primary",
          run: () => put(item),
        });
      } catch {
        say(`Couldn’t move ${item.name} to the trash.`);
      }
    },
    [put, say],
  );

  const restore = useCallback(
    async (item: TrashEntry) => {
      try {
        await send({ type: "restore", id: item.id });
        latest.current.onChanged();
        say(`${item.name} restored.`);
      } catch {
        say(`Couldn’t restore ${item.name}.`);
      }
    },
    [say],
  );

  const deleteForever = useCallback(
    (item: TrashEntry) =>
      setConfirmation({
        title: `Delete ${item.name} forever?`,
        text: "It is removed from all your devices. This can’t be undone.",
        action: "Delete forever",
        run: async () => {
          await send({ type: "remove_forever", id: item.id }).catch(() => {
            throw new Error(`Couldn’t delete ${item.name}. Try again.`);
          });
          latest.current.onChanged();
          say(`${item.name} deleted.`);
        },
      }),
    [say],
  );

  const empty = useCallback(
    (count: number) =>
      setConfirmation({
        title: "Empty the trash?",
        text: `${count === 1 ? "1 item is" : `${count} items are`} removed from all your devices. This can’t be undone.`,
        action: "Empty trash",
        run: async () => {
          await send({ type: "trash_empty" }).catch(() => {
            throw new Error("Couldn’t empty the trash. Try again.");
          });
          latest.current.onChanged();
          say("Trash emptied.");
        },
      }),
    [say],
  );

  const closeConfirmation = useCallback(() => setConfirmation(null), []);

  return useMemo(
    () => ({ moveToTrash, restore, deleteForever, empty, confirmation, closeConfirmation }),
    [moveToTrash, restore, deleteForever, empty, confirmation, closeConfirmation],
  );
}
