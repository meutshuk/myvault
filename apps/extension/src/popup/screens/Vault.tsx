import { useMemo } from "react";
import { browser } from "wxt/browser";

import { Button, Icon, IconButton, ItemGlyph, ItemRow, Menu, TotpBadge } from "../../ui";
import { hostOf } from "../activeTab";
import { AutofillNotice } from "../autofill";
import { HostAccess } from "../HostAccess";
import { useAutofill, useSortOrder, useTotp } from "../hooks";
import type { IndexEntry } from "../ipc";
import { SORT_LABELS, TYPE_ICON, TYPE_LABEL, describeEntry, foldersOf, typeIcon, visibleItems, type SortOrder } from "../items";
import { rowActions, useCopyField, useCopyValue } from "../useCopy";

/** What can be made here. SSH keys and hosts are made in the desktop app. */
export type Kind = "login" | "card" | "note";
const KINDS: Kind[] = ["login", "card", "note"];

/** What the list shows. Kept while an item is open, so going back finds the list as it was. */
export type ListState = { query: string; folderId: string | null };

type Props = {
  items: IndexEntry[];
  /** The page the popup was opened on, if it is a web page. */
  tabUrl: string | null;
  /** The logins saved for that page. */
  matches: IndexEntry[];
  list: ListState;
  onList: (change: Partial<ListState>) => void;
  trashed: number;
  onOpen: (id: string) => void;
  onNew: (kind: Kind) => void;
  onTrash: () => void;
};

export function Vault({ items, tabUrl, matches, list, onList, trashed, onOpen, onNew, onTrash }: Props) {
  const [sort, setSort] = useSortOrder();
  const copy = useCopyField();

  const folders = useMemo(() => foldersOf(items), [items]);
  const folder = folders.find((entry) => entry.id === list.folderId) ?? null;
  const shown = useMemo(() => visibleItems(items, list.query, folder?.id ?? null, sort), [items, list.query, folder, sort]);
  const empty = items.every((entry) => entry.item_type === "folder");

  if (empty) {
    return (
      <>
        <HostAccess />
        <FirstRun trashed={trashed} onNew={onNew} onTrash={onTrash} />
      </>
    );
  }

  return (
    <>
      <div className="mv-listhead">
        <HostAccess />
        <label className="mv-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            placeholder="Search logins, cards and notes"
            aria-label="Search the vault"
            autoComplete="off"
            spellCheck={false}
            value={list.query}
            onChange={(event) => onList({ query: event.target.value })}
          />
        </label>
      </div>

      {tabUrl && matches.length > 0 && list.query === "" ? (
        <section aria-label="For this site">
          <div className="mv-section">
            <h2>For this site</h2>
            <span className="mono mv-host">{hostOf(tabUrl)}</span>
          </div>
          {matches.slice(0, 3).map((entry) => (
            <MatchCard key={entry.id} entry={entry} onOpen={onOpen} copy={copy} />
          ))}
        </section>
      ) : null}

      <section aria-label="Vault items">
        <div className="mv-section has-menus">
          <h2>
            <span className="mv-row-title">{folder?.name ?? "All items"}</span> <span className="mv-count">{shown.length}</span>
          </h2>
          {folders.length > 0 ? <FolderMenu folders={folders} current={folder} onPick={(folderId) => onList({ folderId })} /> : null}
          <SortMenu order={sort} onChange={setSort} />
        </div>
        {shown.length > 0 ? (
          <ul className="mv-list">
            {shown.map((entry) => (
              <ItemRow
                key={entry.id}
                type={entry.item_type}
                icon={typeIcon(entry)}
                image={entry.icon}
                title={entry.name}
                subtitle={describeEntry(entry)}
                favorite={entry.favorite}
                onOpen={() => onOpen(entry.id)}
                actions={rowActions(entry, copy)}
              />
            ))}
          </ul>
        ) : list.query ? (
          <div className="mv-empty" role="status">
            <h2>Nothing matches “{list.query.trim()}”</h2>
            <p>Search looks at names, usernames, websites and hosts.</p>
            <Button variant="secondary" onClick={() => onList({ query: "" })}>
              Clear search
            </Button>
          </div>
        ) : (
          <div className="mv-empty" role="status">
            <p>Nothing here yet.</p>
          </div>
        )}
      </section>
    </>
  );
}

function FolderMenu({ folders, current, onPick }: { folders: IndexEntry[]; current: IndexEntry | null; onPick: (id: string | null) => void }) {
  return (
    <Menu
      className={`mv-icon-btn${current ? " is-on" : ""}`}
      label={`Folder: ${current?.name ?? "All items"}`}
      menuLabel="Folder"
      options={[
        { key: "", label: "All items", checked: current === null, onSelect: () => onPick(null) },
        ...folders.map((folder) => ({
          key: folder.id,
          label: folder.name,
          checked: folder.id === current?.id,
          onSelect: () => onPick(folder.id),
        })),
      ]}
    >
      <Icon name="folder" size={18} />
    </Menu>
  );
}

function SortMenu({ order, onChange }: { order: SortOrder; onChange: (order: SortOrder) => void }) {
  return (
    <Menu
      className="mv-btn mv-btn-ghost mv-btn-compact"
      label={`Sort by: ${SORT_LABELS[order]}`}
      menuLabel="Sort by"
      options={(Object.keys(SORT_LABELS) as SortOrder[]).map((key) => ({
        key,
        label: SORT_LABELS[key],
        checked: key === order,
        onSelect: () => onChange(key),
      }))}
    >
      {SORT_LABELS[order]}
      <Icon name="chevronDown" size={16} />
    </Menu>
  );
}

type MatchProps = { entry: IndexEntry; onOpen: (id: string) => void; copy: ReturnType<typeof useCopyField> };

/** A login for the open page: fill it, copy a part of it, or open it. */
function MatchCard({ entry, onOpen, copy }: MatchProps) {
  const totp = useTotp(entry.id, entry.has_totp);
  const autofill = useAutofill();
  const copyValue = useCopyValue();

  return (
    <div className="mv-match">
      <div className="mv-match-head">
        <button type="button" className="mv-match-open" onClick={() => onOpen(entry.id)}>
          <ItemGlyph type="login" icon="login" image={entry.icon} />
          <span className="mv-row-text">
            <span className="mv-row-title">{entry.name}</span>
            {entry.username ? <span className="mv-row-sub">{entry.username}</span> : null}
          </span>
        </button>
        <Button aria-label={`Fill ${entry.name}`} onClick={() => void autofill.run(entry.id)}>
          Fill
        </Button>
      </div>
      <AutofillNotice failure={autofill.failure} />
      <div className="mv-match-acts">
        <Button variant="secondary" icon="user" aria-label={`Copy username of ${entry.name}`} onClick={() => void copy(entry.id, "username")}>
          Username
        </Button>
        <Button variant="secondary" icon="key" aria-label={`Copy password of ${entry.name}`} onClick={() => void copy(entry.id, "password")}>
          Password
        </Button>
        {totp ? (
          <TotpBadge
            code={totp.code}
            remainingSecs={totp.remaining_secs}
            period={totp.period}
            onCopy={() => void copyValue("One-time code", totp.code)}
          />
        ) : null}
      </div>
    </div>
  );
}

/** What a vault with nothing in it shows. Import is in the desktop app only, so it says that. */
function FirstRun({ trashed, onNew, onTrash }: { trashed: number; onNew: (kind: Kind) => void; onTrash: () => void }) {
  return (
    <div className="mv-firstrun">
      <h1 className="mv-title">Your vault is ready</h1>
      <p className="mv-sub">
        Add your first login here. To bring logins over from another password manager, use Import in the MyVault desktop app.
      </p>
      <Button icon="plus" onClick={() => onNew("login")}>
        Add a login
      </Button>
      <p className="mv-note">Or start with something else</p>
      {KINDS.filter((kind) => kind !== "login").map((kind) => (
        <Button key={kind} variant="ghost" icon={TYPE_ICON[kind]} onClick={() => onNew(kind)}>
          {TYPE_LABEL[kind]}
        </Button>
      ))}
      {trashed > 0 ? (
        <Button variant="ghost" icon="trash" onClick={onTrash}>
          Open the trash ({trashed})
        </Button>
      ) : null}
    </div>
  );
}

/** The buttons of the list's header. */
export function VaultActions({ onNew, onLock }: { onNew: (kind: Kind) => void; onLock: () => void }) {
  return (
    <>
      <IconButton icon="external" label="Open in a window" onClick={popOut} />
      <IconButton icon="lock" label="Lock vault" onClick={onLock} />
      <Menu
        className="mv-btn mv-btn-primary mv-btn-compact"
        menuLabel="New item"
        options={KINDS.map((kind) => ({ key: kind, label: TYPE_LABEL[kind]!, icon: TYPE_ICON[kind], onSelect: () => onNew(kind) }))}
      >
        <Icon name="plus" size={16} />
        New
      </Menu>
    </>
  );
}

async function popOut() {
  await browser.windows.create({ url: browser.runtime.getURL("/popup.html"), type: "popup", width: 400, height: 640 });
  window.close();
}
