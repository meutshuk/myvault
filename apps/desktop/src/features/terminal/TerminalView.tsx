import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

type Props = {
  sessionId: string;
  onData: (id: string, bytes: Uint8Array) => void;
  onResize: (id: string, cols: number, rows: number) => void;
  onReady: (id: string) => void;
  registerWriter: (id: string, writer: (data: Uint8Array) => void) => void;
  unregisterWriter: (id: string) => void;
};

export function TerminalView({
  sessionId,
  onData,
  onResize,
  onReady,
  registerWriter,
  unregisterWriter,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const terminal = new Terminal({
      fontFamily: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 13,
      lineHeight: 1.3,
      cursorBlink: true,
      theme: {
        background: "#141a1c",
        foreground: "#e4e8e6",
        cursor: "#5fb3a1",
        selectionBackground: "rgba(95, 179, 161, 0.3)",
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container);
    fit.fit();

    registerWriter(sessionId, (data) => terminal.write(data));
    const dataSubscription = terminal.onData((input) =>
      onData(sessionId, new TextEncoder().encode(input)),
    );
    const resizeSubscription = terminal.onResize(({ cols, rows }) => onResize(sessionId, cols, rows));
    const observer = new ResizeObserver(() => {
      fit.fit();
    });
    observer.observe(container);

    onResize(sessionId, terminal.cols, terminal.rows);
    onReady(sessionId);

    return () => {
      observer.disconnect();
      dataSubscription.dispose();
      resizeSubscription.dispose();
      unregisterWriter(sessionId);
      terminal.dispose();
    };
  }, [sessionId, onData, onResize, onReady, registerWriter, unregisterWriter]);

  return <div className="terminal" ref={containerRef} />;
}
