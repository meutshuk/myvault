import { FingerprintArt } from "../../components/FingerprintArt";
import { Icon } from "../../components/Icon";
import { formatElapsed } from "../../lib/format";
import type { ItemIndexEntry, SshHostItem } from "../../lib/ipc";
import { useNow } from "../../lib/useNow";
import type { TerminalSession } from "./useSessions";
import "./terminal.css";

function address(host: SshHostItem): string {
  return `${host.username}@${host.hostname}${host.port === 22 ? "" : `:${host.port}`}`;
}

type HeaderProps = {
  session: TerminalSession;
  host: SshHostItem | null;
  onShowHost: () => void;
  onDisconnect: () => void;
  onReconnect: () => void;
};

export function SessionHeader({ session, host, onShowHost, onDisconnect, onReconnect }: HeaderProps) {
  const trustedKey = host?.host_keys[0];
  return (
    <header className="session-head">
      <div className="session-head-text">
        <h1 className="session-title">{session.title}</h1>
        {host && <p className="session-address mono">{address(host)}</p>}
      </div>

      {session.status === "open" && trustedKey && (
        <span className="session-chip is-trust" title={`${trustedKey.key_type} ${trustedKey.fingerprint}`}>
          <FingerprintArt fingerprint={trustedKey.fingerprint} tone="trust" cell={2} label="Picture of the host key" />
          Host key matches
        </span>
      )}
      {session.status === "connecting" && <span className="session-chip">Connecting…</span>}
      {session.status === "closed" && (
        <span className="session-chip is-closed">{session.reason ? `Closed: ${session.reason}` : "Closed"}</span>
      )}

      <div className="session-head-actions">
        <button type="button" className="btn" onClick={onShowHost}>
          Server details
        </button>
        {session.status === "closed" ? (
          <button type="button" className="btn btn-primary" onClick={onReconnect}>
            Reconnect
          </button>
        ) : (
          <button type="button" className="btn btn-danger" onClick={onDisconnect}>
            Disconnect
          </button>
        )}
      </div>
    </header>
  );
}

type StatusProps = {
  session: TerminalSession;
  host: SshHostItem | null;
  items: ItemIndexEntry[];
};

export function SessionStatusBar({ session, host, items }: StatusProps) {
  const now = useNow(15_000);
  const signInId = host ? (host.auth.method === "key" ? host.auth.key_item_id : host.auth.login_item_id) : null;
  const signInName = items.find((item) => item.id === signInId)?.name;

  return (
    <footer className="session-status" aria-label="Session details">
      {session.status === "open" && <span>Connected for {formatElapsed(session.startedAt, now)}</span>}
      {host && signInName && (
        <span>
          {host.auth.method === "key" ? "Signed in with key " : "Signed in with the password from "}
          <span className="mono">{signInName}</span>
        </span>
      )}
      {session.cols && session.rows && (
        <span className="mono">
          {session.cols}×{session.rows}
        </span>
      )}
      <span className="session-status-note">
        <Icon name="lock" size={12} />
        Locking the vault ends this session
      </span>
    </footer>
  );
}
