import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

import { isAndroid } from "../../lib/platform";
import { attachSoftKeyboardInput } from "./softKeyboard";

const FONT_FAMILY = '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

/** Midnight ground and ice text from the dark Arctic Slate palette, in both appearances. */
const THEME = {
  background: "#080e18",
  foreground: "#dde2f1",
  cursor: "#9acee3",
  cursorAccent: "#080e18",
  selectionBackground: "rgba(154, 206, 227, 0.28)",
  black: "#1a202a",
  red: "#ffb4ab",
  green: "#86d19b",
  yellow: "#f0b872",
  blue: "#a1cafb",
  magenta: "#d0b8f0",
  cyan: "#9acee3",
  white: "#c3c7cc",
  brightBlack: "#73777c",
  brightRed: "#ffdad5",
  brightGreen: "#b2e8c0",
  brightYellow: "#fbd9b0",
  brightBlue: "#cfe4ff",
  brightMagenta: "#e8dbff",
  brightCyan: "#cdeefb",
  brightWhite: "#ecf1ff",
};

/** What the phone's key row needs from a running terminal. */
export type TerminalControls = {
  /** Types text as if pasted: wrapped in bracketed paste when the program asked for it. */
  paste: (text: string) => void;
  focus: () => void;
  /** True while a program (vim, less, htop) has switched the arrow keys to application mode. */
  applicationCursor: () => boolean;
};

type Props = {
  sessionId: string;
  fontSize?: number;
  /** Hands the controls out once the terminal exists, and null when it is gone. */
  registerControls?: (id: string, controls: TerminalControls | null) => void;
  onData: (id: string, bytes: Uint8Array) => void;
  onResize: (id: string, cols: number, rows: number) => void;
  registerWriter: (id: string, writer: (data: Uint8Array) => void) => void;
  unregisterWriter: (id: string) => void;
};

export function TerminalView({
  sessionId,
  fontSize = 14,
  registerControls,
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
      fontSize,
      lineHeight: 1.45,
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
      ?.load(`${fontSize}px ${FONT_FAMILY}`)
      .then(() => {
        if (disposed) return;
        terminal.options.fontFamily = FONT_FAMILY;
        fit.fit();
      })
      .catch(() => {});

    registerControls?.(sessionId, {
      paste: (text) => terminal.paste(text),
      focus: () => terminal.focus(),
      applicationCursor: () => terminal.modes.applicationCursorKeysMode,
    });
    registerWriter(sessionId, (data) => terminal.write(data));
    const dataSubscription = terminal.onData((input) =>
      onData(sessionId, new TextEncoder().encode(input)),
    );
    const resizeSubscription = terminal.onResize(({ cols, rows }) => onResize(sessionId, cols, rows));
    const observer = new ResizeObserver(() => {
      fit.fit();
    });
    observer.observe(container);

    // Plain typing on the phone's keyboard needs its own path; see softKeyboard.ts.
    const detachSoftKeyboard =
      isAndroid() && terminal.textarea
        ? attachSoftKeyboardInput(terminal.textarea, (text) => terminal.input(text, true))
        : null;

    onResize(sessionId, terminal.cols, terminal.rows);

    return () => {
      disposed = true;
      detachSoftKeyboard?.();
      observer.disconnect();
      dataSubscription.dispose();
      resizeSubscription.dispose();
      unregisterWriter(sessionId);
      registerControls?.(sessionId, null);
      terminal.dispose();
    };
  }, [sessionId, fontSize, onData, onResize, registerWriter, unregisterWriter, registerControls]);

  return <div className="terminal-host" ref={containerRef} />;
}
