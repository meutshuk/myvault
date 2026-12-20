import { useCallback, useRef, useState } from "react";

import { Button } from "../components/Button";
import { TerminalView, type TerminalControls } from "../features/terminal/TerminalView";
import {
  NO_MODIFIERS,
  applyModifiers,
  extraKeyText,
  hasModifier,
  type ExtraKeyId,
  type Modifiers,
} from "../features/terminal/keys";
import type { TerminalSession } from "../features/terminal/useSessions";
import { ExtraKeys } from "./ExtraKeys";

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
const PHONE_FONT_SIZE = 13;

function reasonText(reason: string | undefined): string {
  return reason && reason !== "disconnected" ? reason : "The connection ended.";
}

/** One SSH session: a thin status bar, the terminal, and the row of keys a phone lacks. */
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
  const [mods, setMods] = useState<Modifiers>(NO_MODIFIERS);
  // The terminal's callbacks outlive a render, so they read the armed keys from a ref.
  const modsRef = useRef(mods);
  const controls = useRef<TerminalControls | null>(null);
  const encoder = useRef(new TextEncoder());
  const decoder = useRef(new TextDecoder());
  const open = session.status === "open";

  const arm = useCallback((next: Modifiers) => {
    modsRef.current = next;
    setMods(next);
  }, []);

  const send = useCallback(
    (text: string) => onData(session.id, encoder.current.encode(text)),
    [onData, session.id],
  );

  // Typed text picks up Ctrl or Alt if one is armed, and then both are released.
  const typed = useCallback(
    (id: string, bytes: Uint8Array) => {
      const current = modsRef.current;
      if (!hasModifier(current)) return onData(id, bytes);
      arm(NO_MODIFIERS);
      onData(id, encoder.current.encode(applyModifiers(decoder.current.decode(bytes), current)));
    },
    [onData, arm],
  );

  const pressKey = (key: ExtraKeyId) => {
    const current = modsRef.current;
    send(extraKeyText(key, controls.current?.applicationCursor() ?? false, current));
    if (hasModifier(current)) arm(NO_MODIFIERS);
  };

  const pressText = (text: string) => {
    const current = modsRef.current;
    send(applyModifiers(text, current));
    if (hasModifier(current)) arm(NO_MODIFIERS);
  };

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) controls.current?.paste(text);
    } catch {
      // Reading the clipboard was refused; there is nothing to paste.
    }
  };

  const registerControls = useCallback((_id: string, value: TerminalControls | null) => {
    controls.current = value;
  }, []);

  return (
    <div className="m-session" hidden={!visible}>
      <div className="m-session-bar">
        <span className={`status-dot is-${session.status}`} aria-hidden="true" />
        <span className="m-session-status" role="status">
          {STATUS_TEXT[session.status]}
          {open && session.latencyMs !== undefined ? ` · ${session.latencyMs} ms` : ""}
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
          fontSize={PHONE_FONT_SIZE}
          onData={typed}
          onResize={onResize}
          registerWriter={registerWriter}
          unregisterWriter={unregisterWriter}
          registerControls={registerControls}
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

      <ExtraKeys
        disabled={!open}
        mods={mods}
        onToggle={(mod) => arm({ ...modsRef.current, [mod]: !modsRef.current[mod] })}
        onKey={pressKey}
        onText={pressText}
        onPaste={() => void paste()}
      />
    </div>
  );
}
