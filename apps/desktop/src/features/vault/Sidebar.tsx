import { useState, type FormEvent, type KeyboardEvent } from "react";

import { Icon, type IconName } from "../../components/Icon";
import { formatDuration, formatElapsed, formatRelative } from "../../lib/format";
import { toMessage, type FolderEntry } from "../../lib/ipc";
import { shortcutLabel } from "../../lib/platform";
import { useNow } from "../../lib/useNow";
import type { SyncState } from "../sync/useSyncStatus";
import type { TerminalSession } from "../terminal/useSessions";

export type Filter = "all" | "favorites" | "login" | "note" | "ssh_host" | "ssh_key";

type Section =
  | { key: Exclude<Filter, "all">; label: string; icon: IconName }
  | { key: "card"; label: string; icon: IconName; soon: true };

/** In the order of the design; cards are not in the vault yet. */
const SECTIONS: Section[] = [
  { key: "favorites", label: "Favorites", icon: "star" },
  { key: "login", label: "Logins", icon: "login" },
  { key: "card", label: "Credit cards", icon: "card", soon: true },
  { key: "ssh_key", label: "SSH keys", icon: "key" },
  { key: "ssh_host", label: "SSH hosts", icon: "terminal" },
  { key: "note", label: "Secure notes", icon: "note" },
];

type Props = {
  counts: Record<Filter, number>;
  /** The highlighted filter, or null while a folder, a session or settings is in front. */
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
  sync: SyncState & { syncNow: () => void };
  autoLockSecs: number;
  settingsActive: boolean;
  onSettings: () => void;
  onLock: () => void;
};

function serverHost(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function pendingLabel(count: number): string {
  return count === 1 ? "1 change waiting to sync" : `${count} changes waiting to sync`;
}

function SyncSummary({ sync, now, onSettings }: { sync: Props["sync"]; now: number; onSettings: () => void }) {
  const { status, error, syncing, lastSyncedAt } = sync;
  if (!status) return null;

  if (!status.configured) {
    return (
      <button type="button" className="sync-card is-off" onClick={onSettings}>
        <span className="sync-title">
          <Icon name="cloudOff" size={16} />
          Sync is off
        </span>
        <span className="sync-sub">Items stay on this device</span>
      </button>
    );
  }

  if (error) {
    return (
      <div className="sync-card is-error" role="status">
        <span className="sync-title">
          <Icon name="syncProblem" size={16} />
          Can’t sync right now
        </span>
        <span className="sync-sub">
          {status.pending_changes > 0
            ? `${pendingLabel(status.pending_changes)}. They’re safe on this device.`
            : "Changes are kept on this device until it reconnects."}
        </span>
        <button type="button" className="btn-link sync-retry" onClick={sync.syncNow} disabled={syncing}>
          {syncing ? "Retrying…" : "Try again"}
        </button>
      </div>
    );
  }

  const title = syncing
    ? "Syncing…"
    : lastSyncedAt
      ? `Synced ${formatRelative(lastSyncedAt, new Date(now))}`
      : "Sync is on";
  return (
    <div className="sync-card" role="status">
      <span className="sync-title">
        <Icon name={syncing ? "sync" : "shieldCheck"} size={16} />
        {title}
      </span>
      <span className="sync-sub mono">
        {status.pending_changes > 0 ? pendingLabel(status.pending_changes) : serverHost(status.server_url)}
      </span>
    </div>
  );
}

type SessionListProps = Pick<
  Props,
  "sessions" | "activeSessionId" | "onOpenSession" | "onReconnect" | "onDismissSession"
> & { now: number };

function SessionList({ sessions, activeSessionId, now, onOpenSession, onReconnect, onDismissSession }: SessionListProps) {
  return (
    <div className="nav-section">
      <p className="nav-section-head nav-section-title" id="sidebar-sessions">
        <Icon name="terminal" />
        Open sessions
      </p>
      <div role="group" aria-labelledby="sidebar-sessions" className="nav-children">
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
                <button type="button" className="btn-link" onClick={() => onReconnect(session.id)}>
                  Reconnect
                </button>
                <button
                  type="button"
                  className="btn-link session-dismiss"
                  onClick={() => onDismissSession(session.id)}
                  aria-label={`Dismiss ${session.title}`}
                >
                  Dismiss
                </button>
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

export function Sidebar({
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
  sync,
  autoLockSecs,
  settingsActive,
  onSettings,
  onLock,
}: Props) {
  const now = useNow(15_000);
  const [sectionsOpen, setSectionsOpen] = useState(true);
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);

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
      <div className="sidebar-main">
        <div className="nav-tree">
          <div className={`nav-root${filter === "all" ? " is-selected" : ""}`}>
            <button
              type="button"
              className="nav-toggle"
              aria-expanded={sectionsOpen}
              aria-label={sectionsOpen ? "Hide sections" : "Show sections"}
              onClick={() => setSectionsOpen((open) => !open)}
            >
              <Icon name={sectionsOpen ? "chevronDown" : "chevronRight"} />
            </button>
            <button
              type="button"
              className="nav-root-button"
              aria-pressed={filter === "all"}
              aria-label={`All items, ${counts.all}`}
              onClick={() => onFilter("all")}
            >
              <Icon name="all" className="nav-root-icon" />
              <span className="nav-label">All items</span>
              <span className="nav-count">{counts.all}</span>
            </button>
          </div>

          {sectionsOpen && (
            <div className="nav-children" role="group" aria-label="Sections">
              {SECTIONS.map((section) =>
                "soon" in section ? (
                  <button
                    key={section.key}
                    type="button"
                    className="nav-item"
                    disabled
                    aria-label={`${section.label}, coming soon`}
                  >
                    <Icon name={section.icon} />
                    <span className="nav-label">{section.label}</span>
                    <span className="soon">Soon</span>
                  </button>
                ) : (
                  <button
                    key={section.key}
                    type="button"
                    className="nav-item"
                    aria-pressed={filter === section.key}
                    aria-label={`${section.label}, ${counts[section.key]}`}
                    onClick={() => onFilter(section.key)}
                  >
                    <Icon name={section.icon} />
                    <span className="nav-label">{section.label}</span>
                    <span className="nav-count">{counts[section.key]}</span>
                  </button>
                ),
              )}
            </div>
          )}
        </div>

        <div className="nav-section nav-folders">
          <div className="nav-section-head">
            <span className="nav-section-title">
              <Icon name="folder" />
              Folders
            </span>
            <span className="nav-section-actions">
              <button
                type="button"
                className="icon-btn is-small"
                aria-label="Add folder"
                title="Add folder"
                onClick={() => setAddingFolder(true)}
              >
                <Icon name="folderAdd" />
              </button>
              <button
                type="button"
                className="icon-btn is-small"
                aria-label="Manage folders"
                title="Manage folders"
                disabled={folders.length === 0}
                onClick={onManageFolders}
              >
                <Icon name="tune" size={16} />
              </button>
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
              <button type="submit" className="btn btn-small btn-primary" disabled={!folderName.trim()}>
                Add
              </button>
              {folderError && (
                <p className="error-text folder-add-error" role="alert">
                  {folderError}
                </p>
              )}
            </form>
          )}

          {folders.length > 0 ? (
            <div className="nav-children" role="group" aria-label="Folders">
              {folders.map((folder) => (
                <button
                  key={folder.id}
                  type="button"
                  className="nav-item"
                  aria-pressed={activeFolderId === folder.id}
                  aria-label={`${folder.name}, ${folderCounts[folder.id] ?? 0}`}
                  onClick={() => onFolder(folder.id)}
                >
                  <Icon name="folder" />
                  <span className="nav-label">{folder.name}</span>
                  <span className="nav-count">{folderCounts[folder.id] ?? 0}</span>
                </button>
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
      </div>

      <div className="sidebar-foot">
        <SyncSummary sync={sync} now={now} onSettings={onSettings} />
        <div className="nav-list">
          <button type="button" className="nav-item" onClick={onLock}>
            <Icon name="lock" />
            <span className="nav-label">Lock now</span>
            <kbd>{shortcutLabel("L")}</kbd>
          </button>
          <p className="sidebar-caption">
            {sessions.some((session) => session.status !== "closed")
              ? `Locks after ${formatDuration(autoLockSecs)} idle and ends open sessions`
              : `Locks itself after ${formatDuration(autoLockSecs)} idle`}
          </p>
          <button
            type="button"
            className="nav-item"
            aria-current={settingsActive ? "page" : undefined}
            onClick={onSettings}
          >
            <Icon name="settings" />
            <span className="nav-label">Settings</span>
          </button>
        </div>
      </div>
    </nav>
  );
}
