import { useState, type FormEvent, type KeyboardEvent } from "react";

import { Icon, type IconName } from "../../components/Icon";
import { Button, IconButton } from "../../components/Button";
import { formatDuration, formatElapsed, formatRelative } from "../../lib/format";
import { toMessage, type FolderEntry } from "../../lib/ipc";
import { shortcutLabel } from "../../lib/platform";
import { useNow } from "../../lib/useNow";
import type { SyncState } from "../sync/useSyncStatus";
import type { TerminalSession } from "../terminal/useSessions";
import { SECTIONS, type Filter } from "./itemFilter";

type Props = {
  homeActive: boolean;
  onHome: () => void;
  counts: Record<Filter, number>;
  /** The highlighted section, or null while something else is in front. */
  filter: Filter | null;
  onFilter: (filter: Filter) => void;
  folders: FolderEntry[];
  /** How many items are in each folder, by folder id. */
  folderCounts: Record<string, number>;
  /** The folder being shown, or null. */
  activeFolderId: string | null;
  onFolder: (id: string) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onManageFolders: () => void;
  sessions: TerminalSession[];
  activeSessionId: string | null;
  onOpenSession: (id: string) => void;
  onReconnect: (id: string) => void;
  onDismissSession: (id: string) => void;
  /** How many logins have a password problem. */
  atRisk: number;
  securityActive: boolean;
  onSecurity: () => void;
  trashCount: number;
  trashActive: boolean;
  onTrash: () => void;
  sync: SyncState & { syncNow: () => void };
  autoLockSecs: number;
  settingsActive: boolean;
  onSettings: () => void;
  onLock: () => void;
};

/** What the Rust core says when the server cannot be reached. */
const OFFLINE = "could not reach the sync server";

function pendingLabel(count: number): string {
  return count === 1 ? "1 change is waiting to sync." : `${count} changes are waiting to sync.`;
}

function blockedLabel(count: number): string {
  return `${count === 1 ? "1 file" : `${count} files`} couldn’t upload. Storage may be full.`;
}

/** One quiet line while all is well, and a box when something needs to be known. */
function SyncLine({ sync, now, onSettings }: { sync: Props["sync"]; now: number; onSettings: () => void }) {
  const { status, error, syncing, lastSyncedAt, attachmentsBlocked } = sync;
  if (!status) return null;

  if (!status.configured) {
    return (
      <button type="button" className="sync-line" title="Items stay on this device" onClick={onSettings}>
        <Icon name="cloudOff" size={16} />
        Sync is off
      </button>
    );
  }

  const pending = status.pending_changes;
  if (error) {
    return (
      <div className="sync-line is-warn" role="status">
        <Icon name={error === OFFLINE ? "cloudOff" : "syncProblem"} size={16} />
        <span>
          {error === OFFLINE ? "Offline." : "Can’t sync right now."}{" "}
          {pending > 0 ? pendingLabel(pending) : "Changes are kept on this device."}{" "}
          <Button variant="link" onClick={sync.syncNow} disabled={syncing}>
            {syncing ? "Trying…" : "Try again"}
          </Button>
        </span>
      </div>
    );
  }
  if (attachmentsBlocked > 0) {
    return (
      <div className="sync-line is-warn" role="status">
        <Icon name="syncProblem" size={16} />
        {blockedLabel(attachmentsBlocked)}
      </div>
    );
  }
  return (
    <p className="sync-line" role="status">
      <Icon name="sync" size={16} />
      {syncing
        ? "Syncing…"
        : pending > 0
          ? pendingLabel(pending)
          : lastSyncedAt
            ? `Synced ${formatRelative(lastSyncedAt, new Date(now))}`
            : "Sync is on"}
    </p>
  );
}

type SessionListProps = Pick<
  Props,
  "sessions" | "activeSessionId" | "onOpenSession" | "onReconnect" | "onDismissSession"
> & { now: number };

function SessionList({ sessions, activeSessionId, now, onOpenSession, onReconnect, onDismissSession }: SessionListProps) {
  return (
    <div className="nav-group">
      <p className="nav-head" id="sidebar-sessions">
        Open sessions
      </p>
      <div role="group" aria-labelledby="sidebar-sessions" className="nav-list">
        {sessions.map((session) =>
          session.status === "closed" ? (
            <div key={session.id} className="session-row is-closed">
              <button
                type="button"
                className="session-open"
                aria-current={session.id === activeSessionId ? "page" : undefined}
                onClick={() => onOpenSession(session.id)}
              >
                <span className="session-dot is-closed" aria-hidden="true" />
                <span className="session-text">
                  <span className="session-name">{session.title}</span>
                  <span className="session-meta">{session.reason ? `Closed: ${session.reason}` : "Closed"}</span>
                </span>
              </button>
              <span className="session-actions">
                <Button variant="link" onClick={() => onReconnect(session.id)}>
                  Reconnect
                </Button>
                <Button
                  variant="link"
                  className="session-dismiss"
                  onClick={() => onDismissSession(session.id)}
                  aria-label={`Dismiss ${session.title}`}
                >
                  Dismiss
                </Button>
              </span>
            </div>
          ) : (
            <button
              key={session.id}
              type="button"
              className="session-row session-open"
              aria-current={session.id === activeSessionId ? "page" : undefined}
              onClick={() => onOpenSession(session.id)}
            >
              <span className={`session-dot is-${session.status}`} aria-hidden="true" />
              <span className="session-name">{session.title}</span>
              <span className="session-meta">
                {session.status === "connecting" ? "Connecting" : formatElapsed(session.startedAt, now)}
              </span>
            </button>
          ),
        )}
      </div>
    </div>
  );
}

type NavItemProps = {
  icon: IconName;
  label: string;
  count?: number;
  onClick: () => void;
  /** A section or folder that narrows the list. */
  pressed?: boolean;
  /** A screen of its own. */
  current?: boolean;
  /** The count is a number of things to fix. */
  alert?: boolean;
};

function NavItem({ icon, label, count, onClick, pressed, current, alert }: NavItemProps) {
  return (
    <button
      type="button"
      className="nav-item"
      aria-pressed={pressed}
      aria-current={current ? "page" : undefined}
      aria-label={count === undefined ? undefined : `${label}, ${count}${alert ? " to fix" : ""}`}
      onClick={onClick}
    >
      <Icon name={icon} />
      <span className="nav-label">{label}</span>
      {count !== undefined && <span className={`nav-count${alert ? " is-alert" : ""}`}>{count}</span>}
    </button>
  );
}

export function Sidebar({
  homeActive,
  onHome,
  counts,
  filter,
  onFilter,
  folders,
  folderCounts,
  activeFolderId,
  onFolder,
  onCreateFolder,
  onManageFolders,
  sessions,
  activeSessionId,
  onOpenSession,
  onReconnect,
  onDismissSession,
  atRisk,
  securityActive,
  onSecurity,
  trashCount,
  trashActive,
  onTrash,
  sync,
  autoLockSecs,
  settingsActive,
  onSettings,
  onLock,
}: Props) {
  const now = useNow(15_000);
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);

  const lockHint = `Locks itself after ${formatDuration(autoLockSecs)} idle${
    sessions.some((session) => session.status !== "closed") ? " and ends open sessions" : ""
  }`;

  function stopAddingFolder() {
    setAddingFolder(false);
    setFolderName("");
    setFolderError(null);
  }

  async function submitFolder(event: FormEvent) {
    event.preventDefault();
    const name = folderName.trim();
    if (!name) return;
    try {
      await onCreateFolder(name);
      stopAddingFolder();
    } catch (err) {
      setFolderError(toMessage(err));
    }
  }

  function folderKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") stopAddingFolder();
  }

  return (
    <nav className="sidebar" aria-label="Vault">
      <div className="nav-list">
        <NavItem icon="home" label="Home" current={homeActive} onClick={onHome} />
        {SECTIONS.map((section) => (
          <NavItem
            key={section.key}
            icon={section.icon}
            label={section.label}
            count={counts[section.key]}
            pressed={filter === section.key}
            onClick={() => onFilter(section.key)}
          />
        ))}
      </div>

      <div className="nav-group">
        <div className="nav-head">
          <span id="sidebar-folders">Folders</span>
          <span className="nav-head-actions">
            <IconButton icon="folderAdd" label="Add folder" onClick={() => setAddingFolder(true)} />
            <IconButton icon="tune" label="Manage folders" disabled={folders.length === 0} onClick={onManageFolders} />
          </span>
        </div>

        {addingFolder && (
          <form className="folder-add" onSubmit={(event) => void submitFolder(event)}>
            <input
              className="input"
              aria-label="Folder name"
              placeholder="Folder name"
              value={folderName}
              autoFocus
              onChange={(event) => setFolderName(event.target.value)}
              onKeyDown={folderKeys}
            />
            <Button variant="primary" size="small" type="submit" disabled={!folderName.trim()}>
              Add
            </Button>
            {folderError && (
              <p className="error-text folder-add-error" role="alert">
                {folderError}
              </p>
            )}
          </form>
        )}

        {folders.length > 0 ? (
          <div className="nav-list" role="group" aria-labelledby="sidebar-folders">
            {folders.map((folder) => (
              <NavItem
                key={folder.id}
                icon="folder"
                label={folder.name}
                count={folderCounts[folder.id] ?? 0}
                pressed={activeFolderId === folder.id}
                onClick={() => onFolder(folder.id)}
              />
            ))}
          </div>
        ) : (
          !addingFolder && <p className="nav-empty">No folders yet</p>
        )}
      </div>

      {sessions.length > 0 && (
        <SessionList
          sessions={sessions}
          activeSessionId={activeSessionId}
          now={now}
          onOpenSession={onOpenSession}
          onReconnect={onReconnect}
          onDismissSession={onDismissSession}
        />
      )}

      <hr className="nav-rule" />
      <div className="nav-list">
        <NavItem
          icon="shieldCheck"
          label="Security"
          count={atRisk || undefined}
          alert
          current={securityActive}
          onClick={onSecurity}
        />
        <NavItem icon="trash" label="Trash" count={trashCount} current={trashActive} onClick={onTrash} />
      </div>

      <div className="nav-list sidebar-foot">
        <SyncLine sync={sync} now={now} onSettings={onSettings} />
        <button type="button" className="nav-item" title={lockHint} onClick={onLock}>
          <Icon name="lock" />
          <span className="nav-label">Lock now</span>
          <kbd>{shortcutLabel("L")}</kbd>
        </button>
        <NavItem icon="settings" label="Settings" current={settingsActive} onClick={onSettings} />
      </div>
    </nav>
  );
}
