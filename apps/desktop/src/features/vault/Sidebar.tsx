import { useEffect, useState } from "react";

import { Icon, type IconName } from "../../components/Icon";
import { formatDuration, formatElapsed, formatRelative } from "../../lib/format";
import { shortcutLabel } from "../../lib/platform";
import type { SyncState } from "../sync/useSyncStatus";
import type { TerminalSession } from "../terminal/useSessions";

export type Filter = "all" | "login" | "note" | "ssh_host" | "ssh_key";

const FILTERS: { key: Filter; label: string; icon: IconName }[] = [
  { key: "all", label: "All items", icon: "all" },
  { key: "login", label: "Logins", icon: "login" },
  { key: "note", label: "Secure notes", icon: "note" },
  { key: "ssh_host", label: "Servers", icon: "server" },
  { key: "ssh_key", label: "SSH keys", icon: "key" },
];

type Props = {
  email: string | null;
  counts: Record<Filter, number>;
  /** The highlighted filter, or null while a session or settings is in front. */
  filter: Filter | null;
  onFilter: (filter: Filter) => void;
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

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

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
      <button type="button" className="sync-card" onClick={onSettings}>
        <Icon name="sync" className="sync-icon is-off" />
        <span className="sync-text">
          <span className="sync-title">Sync is off</span>
          <span className="sync-sub">Items stay on this device</span>
        </span>
      </button>
    );
  }

  if (error) {
    return (
      <div className="sync-card is-error" role="status">
        <Icon name="alert" className="sync-icon is-error" />
        <span className="sync-text">
          <span className="sync-title">Can’t sync right now</span>
          <span className="sync-sub">
            {status.pending_changes > 0
              ? `${pendingLabel(status.pending_changes)}. They’re safe on this device.`
              : "Changes are kept on this device until it reconnects."}
          </span>
          <button type="button" className="btn-link sync-retry" onClick={sync.syncNow} disabled={syncing}>
            {syncing ? "Retrying…" : "Try again"}
          </button>
        </span>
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
      <Icon name="sync" className="sync-icon" />
      <span className="sync-text">
        <span className="sync-title">{title}</span>
        <span className="sync-sub">
          {status.pending_changes > 0 ? pendingLabel(status.pending_changes) : serverHost(status.server_url)}
        </span>
      </span>
    </div>
  );
}

export function Sidebar({
  email,
  counts,
  filter,
  onFilter,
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

  return (
    <nav className="sidebar" aria-label="Vault">
      <div className="sidebar-brand">
        <span className="brand-mark" aria-hidden="true">
          <Icon name="lock" strokeWidth={2} />
        </span>
        <span className="brand-text">
          <span className="brand-name">MyVault</span>
          {email && <span className="brand-account">{email}</span>}
        </span>
      </div>

      <div className="sidebar-group">
        <p className="sidebar-label" id="sidebar-vault">
          Vault
        </p>
        <div role="group" aria-labelledby="sidebar-vault" className="sidebar-list">
          {FILTERS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              className="sidebar-item"
              aria-pressed={filter === entry.key}
              aria-label={`${entry.label}, ${counts[entry.key]}`}
              onClick={() => onFilter(entry.key)}
            >
              <Icon name={entry.icon} />
              <span className="sidebar-item-label">{entry.label}</span>
              <span className="sidebar-count">{counts[entry.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {sessions.length > 0 && (
        <div className="sidebar-group">
          <p className="sidebar-label" id="sidebar-sessions">
            Open sessions
          </p>
          <div role="group" aria-labelledby="sidebar-sessions" className="sidebar-list">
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
                      <span className="session-meta">
                        {session.reason ? `Closed: ${session.reason}` : "Closed"}
                      </span>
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
      )}

      <div className="sidebar-foot">
        <SyncSummary sync={sync} now={now} onSettings={onSettings} />
        <button type="button" className="lock-button" onClick={onLock}>
          <Icon name="lock" />
          <span className="sidebar-item-label">Lock now</span>
          <kbd>{shortcutLabel("L")}</kbd>
        </button>
        <p className="sidebar-caption">
          {sessions.some((session) => session.status !== "closed")
            ? `Locks after ${formatDuration(autoLockSecs)} idle and ends open sessions`
            : `Locks itself after ${formatDuration(autoLockSecs)} idle`}
        </p>
        <button
          type="button"
          className="sidebar-item"
          aria-current={settingsActive ? "page" : undefined}
          onClick={onSettings}
        >
          <Icon name="settings" />
          <span className="sidebar-item-label">Settings</span>
        </button>
      </div>
    </nav>
  );
}
