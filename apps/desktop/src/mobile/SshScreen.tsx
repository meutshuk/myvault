import { Icon } from "../components/Icon";
import { ItemGlyph } from "../components/ItemGlyph";
import type { TerminalSession } from "../features/terminal/useSessions";
import type { ItemIndexEntry } from "../lib/ipc";
import { itemSubtitle } from "../lib/kinds";
import "../features/items/item-row.css";
import "../features/terminal/terminal.css";

type Props = {
  /** Every ssh_host item in the vault. */
  hosts: ItemIndexEntry[];
  sessions: TerminalSession[];
  /** True while a session is open on top; the list stays mounted underneath. */
  hidden: boolean;
  /** The host a connection is being started for, so a second tap does not start another. */
  starting: string | null;
  onConnect: (host: ItemIndexEntry) => void;
  onOpenSession: (session: TerminalSession) => void;
};

const STATUS_TEXT = { connecting: "Connecting", open: "Connected", closed: "Closed" } as const;

/** The SSH tab: the sessions that are open, then every saved server to connect to. */
export function SshScreen({ hosts, sessions, hidden, starting, onConnect, onOpenSession }: Props) {
  return (
    <div className="m-pane is-flush" hidden={hidden}>
      {sessions.length > 0 && (
        <section aria-labelledby="ssh-sessions">
          <h2 className="list-heading m-list-title" id="ssh-sessions">
            Sessions <span className="muted">{sessions.length}</span>
          </h2>
          <div className="m-list">
            {sessions.map((session) => (
              <div key={session.id} className="row">
                <button type="button" className="row-open" onClick={() => onOpenSession(session)}>
                  <span className="m-session-dot">
                    <span className={`status-dot is-${session.status}`} aria-hidden="true" />
                  </span>
                  <span className="row-text">
                    <span className="row-name">
                      <b>{session.title}</b>
                    </span>
                    <span className="row-sub">
                      {STATUS_TEXT[session.status]}
                      {session.status === "open" && session.latencyMs !== undefined ? ` · ${session.latencyMs} ms` : ""}
                    </span>
                  </span>
                  <Icon name="chevronRight" size={20} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="ssh-hosts">
        <h2 className="list-heading m-list-title" id="ssh-hosts">
          Servers <span className="muted">{hosts.length}</span>
        </h2>
        {hosts.length === 0 ? (
          <div className="m-empty" role="status">
            <p className="m-empty-title">No servers yet</p>
            <p className="muted">Add one with the plus button above, choosing “SSH host”.</p>
          </div>
        ) : (
          <div className="m-list">
            {hosts.map((host) => (
              <div key={host.id} className="row">
                <button
                  type="button"
                  className="row-open"
                  disabled={starting !== null}
                  aria-label={`Connect to ${host.name}`}
                  onClick={() => onConnect(host)}
                >
                  <ItemGlyph type={host.item_type} />
                  <span className="row-text">
                    <span className="row-name">
                      <b>{host.name}</b>
                    </span>
                    <span className="row-sub">{starting === host.id ? "Connecting…" : itemSubtitle(host)}</span>
                  </span>
                  <Icon name="terminal" size={20} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
