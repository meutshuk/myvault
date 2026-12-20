import { Icon } from "../components/Icon";
import type { ItemIndexEntry } from "../lib/ipc";
import type { TerminalSession } from "../features/terminal/useSessions";
import "../features/terminal/terminal.css";

type Props = {
  /** Every ssh_host item in the vault. */
  hosts: ItemIndexEntry[];
  sessions: TerminalSession[];
  /** True while a session is open on top; the list stays mounted underneath. */
  hidden: boolean;
  /** The host a connection is being started for, so a second tap does not start another. */
  starting: string | null;
  error: string | null;
  onConnect: (host: ItemIndexEntry) => void;
  onOpenSession: (session: TerminalSession) => void;
};

const STATUS_TEXT = { connecting: "Connecting", open: "Connected", closed: "Closed" } as const;

/** The SSH tab: the sessions that are open, then every saved server to connect to. */
export function SshScreen({ hosts, sessions, hidden, starting, error, onConnect, onOpenSession }: Props) {
  return (
    <div className="m-pane" hidden={hidden}>
      {error && (
        <p className="m-note" role="alert">
          {error}
        </p>
      )}

      {sessions.length > 0 && (
        <section aria-labelledby="ssh-sessions">
          <div className="m-list-head">
            <span className="m-list-heading" id="ssh-sessions">
              Sessions ({sessions.length})
            </span>
          </div>
          <div className="m-rows">
            {sessions.map((session) => (
              <button key={session.id} type="button" className="m-row" onClick={() => onOpenSession(session)}>
                <span className={`status-dot is-${session.status}`} aria-hidden="true" />
                <span className="m-row-text">
                  <span className="m-row-name">{session.title}</span>
                  <span className="m-row-sub mono">
                    {STATUS_TEXT[session.status]}
                    {session.status === "open" && session.latencyMs !== undefined ? ` · ${session.latencyMs} ms` : ""}
                  </span>
                </span>
                <Icon name="chevronRight" size={20} />
              </button>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="ssh-hosts">
        <div className="m-list-head">
          <span className="m-list-heading" id="ssh-hosts">
            Servers ({hosts.length})
          </span>
        </div>
        {hosts.length === 0 ? (
          <div className="m-empty" role="status">
            <p className="m-empty-title">No servers yet</p>
            <p className="muted">Add one from the Vault tab with the plus button, choosing “SSH host”.</p>
          </div>
        ) : (
          <div className="m-rows">
            {hosts.map((host) => (
              <button
                key={host.id}
                type="button"
                className="m-row"
                disabled={starting !== null}
                aria-label={`Connect to ${host.name}`}
                onClick={() => onConnect(host)}
              >
                <Icon name="terminal" size={22} />
                <span className="m-row-text">
                  <span className="m-row-name">{host.name}</span>
                  <span className="m-row-sub mono">
                    {starting === host.id ? "Connecting…" : (host.subtitle ?? host.username ?? "SSH host")}
                  </span>
                </span>
                <Icon name="chevronRight" size={20} />
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
