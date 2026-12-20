import { Button } from "../components/Button";
import { TerminalView } from "../features/terminal/TerminalView";
import type { TerminalSession } from "../features/terminal/useSessions";

type Props = {
  session: TerminalSession;
  /** False when another screen is on top: the terminal stays mounted, so its scrollback is kept. */
  visible: boolean;
  onData: (id: string, bytes: Uint8Array) => void;
  onResize: (id: string, cols: number, rows: number) => void;
  registerWriter: (id: string, writer: (data: Uint8Array) => void) => void;
  unregisterWriter: (id: string) => void;
  onDisconnect: () => void;
  onReconnect: () => void;
  onClose: () => void;
};

const STATUS_TEXT = { connecting: "Connecting…", open: "Connected", closed: "Disconnected" } as const;

function reasonText(reason: string | undefined): string {
  return reason && reason !== "disconnected" ? reason : "The connection ended.";
}

/** One SSH session: a thin status bar over the terminal, and what to do when it ends. */
export function SessionScreen({
  session,
  visible,
  onData,
  onResize,
  registerWriter,
  unregisterWriter,
  onDisconnect,
  onReconnect,
  onClose,
}: Props) {
  return (
    <div className="m-session" hidden={!visible}>
      <div className="m-session-bar">
        <span className={`status-dot is-${session.status}`} aria-hidden="true" />
        <span className="m-session-status" role="status">
          {STATUS_TEXT[session.status]}
          {session.status === "open" && session.latencyMs !== undefined ? ` · ${session.latencyMs} ms` : ""}
        </span>
        {session.status !== "closed" && (
          <Button size="small" onClick={onDisconnect}>
            Disconnect
          </Button>
        )}
      </div>

      <div className="m-session-term">
        <TerminalView
          sessionId={session.id}
          onData={onData}
          onResize={onResize}
          registerWriter={registerWriter}
          unregisterWriter={unregisterWriter}
        />
        {session.status === "closed" && (
          <div className="m-session-ended" role="alert">
            <p className="m-empty-title">{reasonText(session.reason)}</p>
            <div className="m-session-ended-actions">
              <Button variant="primary" onClick={onReconnect}>
                Reconnect
              </Button>
              <Button onClick={onClose}>Close</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
