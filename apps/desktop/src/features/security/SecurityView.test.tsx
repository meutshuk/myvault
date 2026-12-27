import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { ItemIndexEntry, SecurityCheck } from "../../lib/ipc";
import { SecurityContext, type Security } from "../../lib/security";
import { ItemRow } from "../items/ItemRow";
import { ItemAlert, OneTimeCodeHint } from "./ItemAlert";
import { LeakCheckSetting } from "./LeakCheckSetting";
import { SecurityStrip } from "./SecurityStrip";
import { SecurityView } from "./SecurityView";

const login = (id: string, name: string): ItemIndexEntry => ({
  id,
  name,
  item_type: "login",
  username: "me@example.com",
  updated_at: "2026-12-01T10:00:00Z",
});
const ITEMS = [login("s", "Streamly"), login("p", "Parcel Shop"), login("f", "Forum")];

const CHECK: SecurityCheck = {
  checked: 3,
  problems: {
    s: [{ kind: "reused", same_as: ["p"] }],
    p: [{ kind: "reused", same_as: ["s"] }, { kind: "code" }],
    f: [{ kind: "leaked" }, { kind: "weak", why: "short", length: 7 }, { kind: "http", urls: ["http://forum.example"] }],
  },
  ignored: 0,
  leak_check: { checked_at: 1_800_000_000, due: false },
};

function security(over: Partial<Security> = {}): Security {
  return {
    check: CHECK,
    error: null,
    leaks: "idle",
    nameOf: (id) => ITEMS.find((item) => item.id === id)?.name,
    turnOnLeaks: vi.fn(),
    turnOffLeaks: vi.fn(),
    checkLeaksAgain: vi.fn(),
    ignore: vi.fn(),
    showIgnored: vi.fn(),
    ...over,
  };
}

function show(over: Partial<Security> = {}) {
  const value = security(over);
  const handlers = { onOpen: vi.fn(), onChangePassword: vi.fn() };
  render(
    <SecurityContext value={value}>
      <SecurityView items={ITEMS} {...handlers} />
    </SecurityContext>,
  );
  return { ...value, ...handlers };
}

describe("SecurityView", () => {
  it("groups what it found, the most serious first", () => {
    show();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toEqual([
      "Leak check is on",
      "Leaked",
      "Reused",
      "Weak",
      "Unprotected websites",
      "Could use a one-time code",
    ]);
    const reused = within(screen.getByRole("region", { name: "Reused" }));
    expect(reused.getAllByRole("listitem")).toHaveLength(2);
    expect(reused.getByText("Same password as Streamly")).toBeInTheDocument();
    expect(screen.getByText("3 logins checked on this device")).toBeInTheDocument();
  });

  it("offers a fix and a way to ignore for each", () => {
    const { onChangePassword, onOpen, ignore } = show();
    const leaked = within(screen.getByRole("region", { name: "Leaked" }));
    fireEvent.click(leaked.getByRole("button", { name: "Change password of Forum" }));
    expect(onChangePassword).toHaveBeenCalledWith("f");
    fireEvent.click(leaked.getByRole("button", { name: "Ignore this warning for Forum" }));
    expect(ignore).toHaveBeenCalledWith("f", "Forum", "leaked");

    const http = within(screen.getByRole("region", { name: "Unprotected websites" }));
    fireEvent.click(http.getByRole("button", { name: "Open Forum" }));
    expect(onOpen).toHaveBeenCalledWith("f");
  });

  it("says when there is nothing to fix, and what is ignored", () => {
    const { showIgnored } = show({ check: { ...CHECK, problems: {}, ignored: 2 } });
    expect(screen.getByRole("heading", { name: "Nothing to fix" })).toBeInTheDocument();
    expect(screen.getByText(/2 warnings ignored/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show again" }));
    expect(showIgnored).toHaveBeenCalled();
  });

  it("does not call an empty vault safe", () => {
    show({ check: { ...CHECK, checked: 0, problems: {} } });
    expect(screen.getByText("No logins to check yet")).toBeInTheDocument();
    expect(screen.queryByText("Nothing to fix")).not.toBeInTheDocument();
  });

  it("says so when the check did not work", () => {
    show({ check: null, error: "storage error" });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t check your passwords: storage error");
  });
});

describe("the leak check", () => {
  it("explains what is sent before it is turned on", () => {
    const { turnOnLeaks } = show({ check: { ...CHECK, leak_check: null } });
    expect(screen.getByText(/first 5 characters of a scrambled copy, never the password/)).toBeInTheDocument();
    expect(screen.getByText(/can see your internet address/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Turn on leak check" }));
    expect(turnOnLeaks).toHaveBeenCalled();
  });

  it("can be run again and turned off", () => {
    const { checkLeaksAgain, turnOffLeaks } = show();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(checkLeaksAgain).toHaveBeenCalled();
    expect(turnOffLeaks).toHaveBeenCalled();
  });

  it("tells that it is busy, or that it failed", () => {
    show({ leaks: "checking" });
    expect(screen.getByRole("status")).toHaveTextContent("This takes a few seconds");
  });

  it("offers another try after a failure", () => {
    const { checkLeaksAgain } = show({ leaks: "failed" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(checkLeaksAgain).toHaveBeenCalled();
  });

  it("has a switch in Settings", () => {
    const off = security({ check: { ...CHECK, leak_check: null } });
    const { rerender } = render(<LeakCheckSetting />, {
      wrapper: ({ children }) => <SecurityContext value={off}>{children}</SecurityContext>,
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Leak check" }));
    expect(off.turnOnLeaks).toHaveBeenCalled();
    rerender(<LeakCheckSetting />);
    expect(screen.getByRole("checkbox", { name: "Leak check" })).not.toBeChecked();
  });
});

describe("warnings elsewhere", () => {
  const inside = (over: Partial<Security>, node: React.ReactNode) =>
    render(<SecurityContext value={security(over)}>{node}</SecurityContext>);

  it("marks a login with a password problem in a list, and says why", () => {
    inside(
      {},
      ITEMS.map((item) => <ItemRow key={item.id} item={item} actions={[]} onOpen={vi.fn()} />),
    );
    expect(screen.getByRole("img", { name: "Found in a known leak" })).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: /^Same password as/ })).toHaveLength(2);
  });

  it("does not mark a login that only lacks a code or has an http address", () => {
    const problems: SecurityCheck["problems"] = { s: [{ kind: "http", urls: ["http://a.example"] }, { kind: "code" }] };
    inside({ check: { ...CHECK, problems } }, <ItemRow item={ITEMS[0]} actions={[]} onOpen={vi.fn()} />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("puts the worst problem above an open login", () => {
    const onEdit = vi.fn();
    inside({}, <ItemAlert id="f" websites={1} onEdit={onEdit} />);
    expect(screen.getByRole("note")).toHaveTextContent("This password was found in a known leak.");
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(onEdit).toHaveBeenCalled();
  });

  it("only hints at a missing one-time code", () => {
    inside(
      { check: { ...CHECK, problems: { s: [{ kind: "code" }] } } },
      <>
        <ItemAlert id="s" websites={1} onEdit={vi.fn()} />
        <OneTimeCodeHint id="s" />
      </>,
    );
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.getByText(/supports one-time codes/)).toBeInTheDocument();
  });

  it.each([
    [CHECK, "3 logins need attention1 leaked, 2 reused, 1 weak, 1 on an unprotected website"],
    [{ ...CHECK, problems: {} }, "No password problems3 logins checked on this device"],
    [null, "SecurityChecking your passwords…"],
  ])("sums it up on Home", (check, text) => {
    const onOpen = vi.fn();
    inside({ check }, <SecurityStrip onOpen={onOpen} />);
    const strip = screen.getByRole("button");
    expect(strip).toHaveTextContent(text);
    fireEvent.click(strip);
    expect(onOpen).toHaveBeenCalled();
  });
});
