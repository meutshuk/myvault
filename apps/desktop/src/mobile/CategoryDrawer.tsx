import { useEffect, useRef } from "react";

import { Icon, type IconName } from "../components/Icon";
import { cx } from "../lib/cx";
import { countByFolder, countItems, type Filter, type ItemView } from "../features/vault/itemFilter";
import type { FolderEntry, ItemIndexEntry } from "../lib/ipc";
import { SECTION_HEADINGS } from "./sections";

const SECTIONS: { key: Filter; icon: IconName }[] = [
  { key: "all", icon: "all" },
  { key: "favorites", icon: "star" },
  { key: "login", icon: "login" },
  { key: "card", icon: "card" },
  { key: "ssh_key", icon: "key" },
  { key: "ssh_host", icon: "terminal" },
  { key: "note", icon: "note" },
];

type Props = {
  items: ItemIndexEntry[];
  folders: FolderEntry[];
  view: ItemView;
  onPick: (next: { filter: Filter; folderId: string | null }) => void;
  onClose: () => void;
};

/** The section and folder list, slid in from the left over the vault. */
export function CategoryDrawer({ items, folders, view, onPick, onClose }: Props) {
  const counts = countItems(items);
  const folderCounts = countByFolder(items);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <div className="m-drawer-layer">
      <button type="button" className="m-scrim" aria-label="Close menu" onClick={onClose} tabIndex={-1} />
      <aside className="m-drawer" role="dialog" aria-modal="true" aria-label="Vault sections">
        <div className="m-drawer-head">
          <span className="m-drawer-title">Vault</span>
          <button ref={closeRef} type="button" className="m-icon-btn" aria-label="Close menu" onClick={onClose}>
            <Icon name="close" size={22} />
          </button>
        </div>

        <nav className="m-drawer-list" aria-label="Sections">
          {SECTIONS.map(({ key, icon }) => {
            const active = !view.folderId && view.filter === key;
            return (
              <button
                key={key}
                type="button"
                className={cx("m-drawer-item", active && "is-active")}
                aria-current={active ? "true" : undefined}
                onClick={() => onPick({ filter: key, folderId: null })}
              >
                <Icon name={icon} size={20} />
                <span className="m-drawer-label">{SECTION_HEADINGS[key]}</span>
                <span className="m-drawer-count">{counts[key]}</span>
              </button>
            );
          })}
        </nav>

        {folders.length > 0 && (
          <>
            <p className="m-drawer-section">Folders</p>
            <nav className="m-drawer-list" aria-label="Folders">
              {folders.map((folder) => {
                const active = view.folderId === folder.id;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    className={cx("m-drawer-item", active && "is-active")}
                    aria-current={active ? "true" : undefined}
                    onClick={() => onPick({ filter: "all", folderId: folder.id })}
                  >
                    <Icon name="folder" size={20} />
                    <span className="m-drawer-label">{folder.name}</span>
                    <span className="m-drawer-count">{folderCounts[folder.id] ?? 0}</span>
                  </button>
                );
              })}
            </nav>
          </>
        )}
      </aside>
    </div>
  );
}
