import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { QuickRun } from "./QuickRun";
import { QUICK_COMMANDS, quickRunBytes } from "./quickCommands";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("QuickRun", () => {
  it("offers the fixed set of commands as chips, in a group named Quick run", () => {
    render(<QuickRun onSend={vi.fn()} />);
    const group = screen.getByRole("group", { name: "Quick run" });
    const chips = [...group.querySelectorAll("button")].map((chip) => chip.textContent);
    expect(chips).toEqual(["uptime", "whoami", "df -h", "ls -la", "docker ps", "clear"]);
    expect(chips).toEqual([...QUICK_COMMANDS]);
  });

  it("sends each command followed by Enter, as typing it would", () => {
    const onSend = vi.fn();
    render(<QuickRun onSend={onSend} />);

    for (const command of QUICK_COMMANDS) {
      fireEvent.click(screen.getByRole("button", { name: command }));
    }

    expect(onSend).toHaveBeenCalledTimes(QUICK_COMMANDS.length);
    expect(onSend.mock.calls.map(([bytes]) => text(bytes as Uint8Array))).toEqual(
      QUICK_COMMANDS.map((command) => `${command}\r`),
    );
  });

  it("only ever sends one of the fixed commands", () => {
    // Nothing a person types can reach the terminal this way: the component has no input.
    render(<QuickRun onSend={vi.fn()} />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(text(quickRunBytes("df -h"))).toBe("df -h\r");
  });

  it("does nothing until the shell is open", () => {
    const onSend = vi.fn();
    render(<QuickRun disabled onSend={onSend} />);
    const chip = screen.getByRole("button", { name: "uptime" });
    expect(chip).toBeDisabled();
    fireEvent.click(chip);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("gives the keyboard back to the terminal after a click", () => {
    render(
      <section className="terminal-window">
        <div className="terminal-panel" hidden>
          <textarea className="xterm-helper-textarea" aria-label="other session" />
        </div>
        <div className="terminal-panel">
          <textarea className="xterm-helper-textarea" aria-label="this session" />
        </div>
        <QuickRun onSend={vi.fn()} />
      </section>,
    );

    fireEvent.click(screen.getByRole("button", { name: "whoami" }));
    expect(screen.getByLabelText("this session")).toHaveFocus();
  });

  it("is quiet about clear, which throws output away", () => {
    render(<QuickRun onSend={vi.fn()} />);
    expect(screen.getByRole("button", { name: "clear" })).toHaveClass("is-quiet");
    expect(screen.getByRole("button", { name: "uptime" })).not.toHaveClass("is-quiet");
  });
});
