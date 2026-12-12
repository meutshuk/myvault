import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

const FONT_FAMILY = '"Atkinson Hyperlegible Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

/** Graphite ground, brass cursor; ANSI colours tuned to sit with the app palette. */
const THEME = {
  background: "#121518",
  foreground: "#e6e3dc",
  cursor: "#d4a95b",
  cursorAccent: "#121518",
  selectionBackground: "rgba(212, 169, 91, 0.28)",
  black: "#1b1f24",
  red: "#ef6f67",
  green: "#8cc28a",
  yellow: "#e8c27e",
  blue: "#7aa7d9",
  magenta: "#c79bd6",
  cyan: "#6db3a0",
  white: "#d5d1c8",
  brightBlack: "#5d6670",
  brightRed: "#f5958f",
  brightGreen: "#a9d6a6",
  brightYellow: "#f0d49f",
  brightBlue: "#9fc1e6",
  brightMagenta: "#dab8e4",
  brightCyan: "#93cbbb",
  brightWhite: "#f4f1ea",
};

type Props = {
  sessionId: string;
  onData: (id: string, bytes: Uint8Array) => void;
  onResize: (id: string, cols: number, rows: number) => void;
  registerWriter: (id: string, writer: (data: Uint8Array) => void) => void;
  unregisterWriter: (id: string) => void;
};

export function TerminalView({
  sessionId,
  onData,
  onResize,
  registerWriter,
  unregisterWriter,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const terminal = new Terminal({
      fontFamily: FONT_FAMILY,
      fontSize: 13,
      lineHeight: 1.3,
      cursorBlink: true,
      theme: THEME,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container);
    fit.fit();

    // xterm measures the font when it opens; measure again once the self-hosted
    // mono face has loaded so the cell grid matches the glyphs.
    let disposed = false;
    document.fonts
      ?.load(`13px ${FONT_FAMILY}`)
      .then(() => {
        if (disposed) return;
        terminal.options.fontFamily = FONT_FAMILY;
        fit.fit();
      })
      .catch(() => {});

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

    return () => {
      disposed = true;
      observer.disconnect();
      dataSubscription.dispose();
      resizeSubscription.dispose();
      unregisterWriter(sessionId);
      terminal.dispose();
    };
  }, [sessionId, onData, onResize, registerWriter, unregisterWriter]);

  return <div className="terminal-host" ref={containerRef} />;
}
