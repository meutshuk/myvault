import { FingerprintArt } from "../../components/FingerprintArt";
import { Icon } from "../../components/Icon";
import { Button, IconButton } from "../../components/Button";
import { formatElapsed } from "../../lib/format";
import type { ItemIndexEntry, SshHostItem } from "../../lib/ipc";
import { useNow } from "../../lib/useNow";
import { CopySshButton } from "./CopySshButton";
import type { TerminalSession } from "./useSessions";
import "./terminal.css";

function address(host: SshHostItem): string {
  return `${host.username}@${host.hostname}${host.port === 22 ? "" : `:${host.port}`}`;
}

function signInName(host: SshHostItem | null, items: ItemIndexEntry[]): string | undefined {
  if (!host) return undefined;
  const id = host.auth.method === "key" ? host.auth.key_item_id : host.auth.login_item_id;
  return items.find((item) => item.id === id)?.name;
}

type HeaderProps = {
  session: TerminalSession;
  host: SshHostItem | null;
  items?: ItemIndexEntry[];
  onBack?: () => void;
  onShowHost: () => void;
  onDisconnect: () => void;
  onReconnect: () => void;
};

/** The context bar above the terminal window. */
export function SessionHeader({ session, host, items = [], onBack, onShowHost, onDisconnect, onReconnect }: HeaderProps) {
  const trustedKey = host?.host_keys[0];
  const keyName = signInName(host, items);
  return (
    <header className="session-head">
      <div className="session-head-start">
        {onBack && (
          <Button size="small" onClick={onBack}>
            <Icon name="back" size={16} />
            Back to vault
          </Button>
        )}
        <h1 className="visually-hidden">{session.title}</h1>
        <span className="session-pill">
          <span className={`status-dot is-${session.status}`} aria-hidden="true" />
          <span className="session-address mono">{host ? address(host) : session.title}</span>
          {keyName && (
            <>
              <span className="session-pill-sep" aria-hidden="true">
                •
              </span>
              <span className="session-key mono">{keyName}</span>
            </>
          )}
        </span>
      </div>

      <div className="session-head-actions">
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
        <IconButton icon="info" label="Host details" bordered onClick={onShowHost} />
        <CopySshButton hostId={session.hostId} />
        {session.status === "closed" ? (
          <Button variant="primary" size="small" onClick={onReconnect}>
            <Icon name="sync" size={16} />
            Reconnect
          </Button>
        ) : (
          <Button variant="danger" size="small" onClick={onDisconnect}>
            <Icon name="power" size={16} />
            Disconnect
          </Button>
        )}
      </div>
    </header>
  );
}

/** The dark title bar of the terminal window. */
export function TerminalChrome({ session, host }: { session: TerminalSession; host: SshHostItem | null }) {
  return (
    <div className="terminal-chrome">
      <span className="terminal-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      <span className="terminal-chrome-title mono">ssh {host ? address(host) : session.title}</span>
      <span className="terminal-chrome-end mono">
        <span>UTF-8</span>
        {session.status === "open" && session.latencyMs !== undefined && (
          <span className="terminal-latency" title="Round trip to the server">
            {session.latencyMs}ms
          </span>
        )}
      </span>
    </div>
  );
}

type StatusProps = {
  session: TerminalSession;
  host: SshHostItem | null;
  items: ItemIndexEntry[];
};

export function SessionStatusBar({ session, host, items }: StatusProps) {
  const now = useNow(15_000);
  const keyName = signInName(host, items);

  return (
    <footer className="session-status" aria-label="Session details">
      {session.status === "open" && <span>Connected for {formatElapsed(session.startedAt, now)}</span>}
      {host && keyName && (
        <span>
          {host.auth.method === "key" ? "Signed in with key " : "Signed in with the password from "}
          <span className="mono">{keyName}</span>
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
