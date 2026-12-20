import { act, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TerminalControls } from "../features/terminal/TerminalView";

const term = vi.hoisted(() => ({
  typed: null as null | ((id: string, bytes: Uint8Array) => void),
  controls: { paste: vi.fn(), focus: vi.fn(), applicationCursor: vi.fn(() => false) },
}));

vi.mock("../features/terminal/TerminalView", async () => {
  const { useEffect } = await import("react");
  return {
    TerminalView: (props: {
      sessionId: string;
      fontSize?: number;
      onData: (id: string, bytes: Uint8Array) => void;
      registerControls?: (id: string, controls: TerminalControls | null) => void;
    }) => {
      term.typed = props.onData;
      const { registerControls, sessionId } = props;
      useEffect(() => {
        registerControls?.(sessionId, term.controls);
        return () => registerControls?.(sessionId, null);
      }, [registerControls, sessionId]);
      return <div data-testid="terminal" data-font-size={props.fontSize} />;
    },
  };
});

import type { TerminalSession } from "../features/terminal/useSessions";
import { SessionScreen } from "./SessionScreen";

const session = (over: Partial<TerminalSession> = {}): TerminalSession => ({
  id: "s1",
  hostId: "h1",
  title: "prod",
  status: "open",
  startedAt: 0,
  ...over,
});

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

function setup(over: Partial<TerminalSession> = {}) {
  const onData = vi.fn();
  render(
    <SessionScreen
      session={session(over)}
      visible
      onData={onData}
      onResize={() => {}}
      registerWriter={() => {}}
      unregisterWriter={() => {}}
      onDisconnect={() => {}}
      onReconnect={() => {}}
      onClose={() => {}}
    />,
  );
  const sent = () => onData.mock.calls.map(([, bytes]) => decode(bytes as Uint8Array));
  const typeOnKeyboard = (text: string) => act(() => term.typed?.("s1", new TextEncoder().encode(text)));
  return { onData, sent, typeOnKeyboard };
}

beforeEach(() => {
  term.controls.paste.mockClear();
  term.controls.applicationCursor.mockReturnValue(false);
  Object.defineProperty(navigator, "clipboard", {
    value: { readText: vi.fn().mockResolvedValue("echo hi") },
    configurable: true,
  });
});

describe("SessionScreen keys", () => {
  it("uses a phone-sized font", () => {
    setup();
    expect(screen.getByTestId("terminal")).toHaveAttribute("data-font-size", "13");
  });

  it("passes plain typing straight through", () => {
    const { sent, typeOnKeyboard } = setup();
    typeOnKeyboard("l");
    expect(sent()).toEqual(["l"]);
  });

  it("sends Esc, Tab, symbols and arrows", () => {
    const { sent } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Escape" }));
    fireEvent.click(screen.getByRole("button", { name: "Tab" }));
    fireEvent.click(screen.getByRole("button", { name: "Type |" }));
    fireEvent.click(screen.getByRole("button", { name: "Up arrow" }));
    expect(sent()).toEqual(["\x1b", "\t", "|", "\x1b[A"]);
  });

  it("switches the arrows to application mode when the program asks", () => {
    term.controls.applicationCursor.mockReturnValue(true);
    const { sent } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Down arrow" }));
    expect(sent()).toEqual(["\x1bOB"]);
  });

  it("turns the next typed letter into a control code, once", () => {
    const { sent, typeOnKeyboard } = setup();
    const ctrl = screen.getByRole("button", { name: "Ctrl" });
    fireEvent.click(ctrl);
    expect(ctrl).toHaveAttribute("aria-pressed", "true");

    typeOnKeyboard("c");
    expect(sent()).toEqual(["\x03"]);
    expect(ctrl).toHaveAttribute("aria-pressed", "false");

    typeOnKeyboard("c");
    expect(sent()).toEqual(["\x03", "c"]);
  });

  it("lets Ctrl be turned off again without typing", () => {
    const { sent, typeOnKeyboard } = setup();
    const ctrl = screen.getByRole("button", { name: "Ctrl" });
    fireEvent.click(ctrl);
    fireEvent.click(ctrl);
    typeOnKeyboard("c");
    expect(sent()).toEqual(["c"]);
  });

  it("applies Alt to the next key and combines with an arrow", () => {
    const { sent, typeOnKeyboard } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Alt" }));
    typeOnKeyboard("b");
    fireEvent.click(screen.getByRole("button", { name: "Ctrl" }));
    fireEvent.click(screen.getByRole("button", { name: "Left arrow" }));
    expect(sent()).toEqual(["\x1bb", "\x1b[1;5D"]);
  });

  it("applies an armed Ctrl to a symbol key too", () => {
    const { sent } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Ctrl" }));
    fireEvent.click(screen.getByRole("button", { name: "Type _" }));
    expect(sent()).toEqual(["\x1f"]);
  });

  it("pastes the clipboard through the terminal", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Paste" }));
    await waitFor(() => expect(term.controls.paste).toHaveBeenCalledWith("echo hi"));
  });

  it("does nothing when the clipboard cannot be read", async () => {
    (navigator.clipboard.readText as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("denied"));
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Paste" }));
    await Promise.resolve();
    expect(term.controls.paste).not.toHaveBeenCalled();
  });

  it("does not take focus from the keyboard when a key is pressed", () => {
    setup();
    const key = screen.getByRole("button", { name: "Escape" });
    const down = createEvent.mouseDown(key);
    fireEvent(key, down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("disables the keys until the session is open", () => {
    setup({ status: "connecting" });
    expect(screen.getByRole("button", { name: "Escape" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Paste" })).toBeDisabled();
  });
});
