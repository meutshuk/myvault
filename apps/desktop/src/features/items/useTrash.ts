import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Confirmation } from "../../components/ConfirmDialog";
import { countItemsLabel, joinNames } from "../../lib/format";
import { api, type ItemType, type TrashEntry } from "../../lib/ipc";
import { couldNot, useSay } from "../../lib/toast";

type Named = { id: string; name: string; item_type: ItemType };

type Options = {
  /** The vault changed: load it again, and sync. */
  onChanged: () => void;
  /** The item is in the trash, so a screen that shows it has to close. */
  onTrashed: (id: string) => void;
  /** The person took it back with Undo. */
  onUndone: (id: string) => void;
};

/** Moving items to the trash and back, and deleting them for good. Shared by desktop and phone. */
export function useTrash(options: Options) {
  const say = useSay();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });

  const put = useCallback(
    async (item: Named) => {
      await api.itemTrash(item.id);
      latest.current.onTrashed(item.id);
      latest.current.onChanged();
      say(`${item.name} moved to Trash.`, () => {
        api
          .itemRestore(item.id)
          .then(() => {
            latest.current.onChanged();
            latest.current.onUndone(item.id);
          })
          .catch((err) => say(couldNot(`restore ${item.name}`, err)));
      });
    },
    [say],
  );

  /** Asks first only when SSH hosts stop working without the item. */
  const moveToTrash = useCallback(
    async (item: Named) => {
      try {
        const kind = item.item_type === "ssh_key" ? "key" : item.item_type === "login" ? "login" : null;
        const hosts = kind ? await api.itemUsedBy(item.id) : [];
        if (hosts.length === 0) return await put(item);
        setConfirmation({
          title: `Move ${item.name} to the trash?`,
          text: `Used by ${joinNames(hosts.map((host) => host.name))}. ${
            hosts.length === 1 ? "It" : "They"
          } can’t connect while this ${kind} is in the trash.`,
          action: "Move to trash",
          tone: "primary",
          run: () => put(item),
        });
      } catch (err) {
        say(couldNot(`move ${item.name} to the trash`, err));
      }
    },
    [put, say],
  );

  const restore = useCallback(
    async (item: Named) => {
      try {
        await api.itemRestore(item.id);
        latest.current.onChanged();
        say(`${item.name} restored.`);
      } catch (err) {
        say(couldNot(`restore ${item.name}`, err));
      }
    },
    [say],
  );

  const deleteForever = useCallback(
    (item: Named) =>
      setConfirmation({
        title: `Delete ${item.name} forever?`,
        text: "It is removed from all your devices. This can’t be undone.",
        action: "Delete forever",
        run: async () => {
          await api.itemDeleteForever(item.id);
          latest.current.onChanged();
          say(`${item.name} deleted.`);
        },
      }),
    [say],
  );

  const empty = useCallback(
    (entries: TrashEntry[]) =>
      setConfirmation({
        title: "Empty the trash?",
        text: `${countItemsLabel(entries.length)} ${
          entries.length === 1 ? "is" : "are"
        } removed from all your devices. This can’t be undone.`,
        action: "Empty trash",
        run: async () => {
          await api.trashEmpty();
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
