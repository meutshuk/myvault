import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import type { ItemIndexEntry, SshHostItem } from "../../lib/ipc";
import { SessionHeader, SessionStatusBar, TerminalChrome } from "./SessionChrome";
import type { TerminalSession } from "./useSessions";

beforeEach(() => resetFakeApi());

const host: SshHostItem = {
  type: "ssh_host",
  name: "prod-web-01",
  hostname: "10.0.0.4",
  port: 2222,
  username: "deploy",
  auth: { method: "key", key_item_id: "k1" },
  host_keys: [
    {
      key_type: "ssh-ed25519",
      fingerprint: "SHA256:eCX0JCAxMIWiWW5CTArqllfOkOEEeYtq5ZYD33uAr2g",
      added_at: "2026-11-02T09:00:00Z",
    },
  ],
  notes: "",
};

const items: ItemIndexEntry[] = [
  { id: "k1", item_type: "ssh_key", name: "laptop-ed25519", username: null, updated_at: "2026-01-01T00:00:00Z" },
];

const session = (overrides: Partial<TerminalSession> = {}): TerminalSession => ({
  id: "s1",
  hostId: "h1",
  title: "prod-web-01",
  status: "open",
  startedAt: Date.now() - 14 * 60_000,
  cols: 120,
  rows: 32,
  ...overrides,
});

function header(overrides: Partial<TerminalSession> = {}) {
  const handlers = { onShowHost: vi.fn(), onDisconnect: vi.fn(), onReconnect: vi.fn() };
  render(<SessionHeader session={session(overrides)} host={host} {...handlers} />);
  return handlers;
}

describe("SessionHeader", () => {
  it("shows the address and that the host key matches", () => {
    const handlers = header();
    expect(screen.getByText("deploy@10.0.0.4:2222")).toBeInTheDocument();
    expect(screen.getByText("Host key matches")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /disconnect/i }));
    expect(handlers.onDisconnect).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /host details/i }));
    expect(handlers.onShowHost).toHaveBeenCalled();
  });

  it("does not claim a match while still connecting", () => {
    header({ status: "connecting" });
    expect(screen.getByText("Connecting…")).toBeInTheDocument();
    expect(screen.queryByText("Host key matches")).not.toBeInTheDocument();
  });

  it("offers to reconnect a closed session", () => {
    const handlers = header({ status: "closed", reason: "connection error" });
    expect(screen.getByText("Closed: connection error")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /reconnect/i }));
    expect(handlers.onReconnect).toHaveBeenCalled();
  });
});

describe("Copy SSH", () => {
  it("is on the context bar for an open session and for a closed one", () => {
    header();
    expect(screen.getByRole("button", { name: "Copy SSH" })).toBeInTheDocument();
    cleanup();
    header({ status: "closed", reason: "disconnected" });
    expect(screen.getByRole("button", { name: "Copy SSH" })).toBeInTheDocument();
  });

  it("copies through the Rust core, by the id of the session's host", async () => {
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    header();
    fireEvent.click(screen.getByRole("button", { name: "Copy SSH" }));
    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("h1", "connect_command"));
  });
});

describe("SessionStatusBar", () => {
  it("shows how long it has been connected, the signing key and the size", () => {
    render(<SessionStatusBar session={session()} host={host} items={items} />);
    expect(screen.getByText("Connected for 14 min")).toBeInTheDocument();
    expect(screen.getByText("laptop-ed25519")).toBeInTheDocument();
    expect(screen.getByText("120×32")).toBeInTheDocument();
    expect(screen.getByText(/locking the vault ends this session/i)).toBeInTheDocument();
  });
});

describe("session context bar and window", () => {
  it("goes back to the vault and names the key in use", () => {
    const onBack = vi.fn();
    render(
      <SessionHeader
        session={session()}
        host={host}
        items={items}
        onBack={onBack}
        onShowHost={vi.fn()}
        onDisconnect={vi.fn()}
        onReconnect={vi.fn()}
      />,
    );
    expect(screen.getByText("laptop-ed25519")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /back to vault/i }));
    expect(onBack).toHaveBeenCalled();
  });

  it("titles the terminal window with the ssh address", () => {
    render(<TerminalChrome session={session()} host={host} />);
    expect(screen.getByText("ssh deploy@10.0.0.4:2222")).toBeInTheDocument();
  });

  it("shows the round trip to the server beside the encoding", () => {
    render(<TerminalChrome session={session({ latencyMs: 14 })} host={host} />);
    expect(screen.getByText("UTF-8")).toBeInTheDocument();
    expect(screen.getByText("14ms")).toBeInTheDocument();
    expect(screen.getByText("14ms")).toHaveAttribute("title", "Round trip to the server");
  });

  it("shows no latency before the first check, while connecting or once closed", () => {
    for (const overrides of [
      { latencyMs: undefined },
      { status: "connecting" as const, latencyMs: 14 },
      { status: "closed" as const, latencyMs: 14 },
    ]) {
      const { unmount } = render(<TerminalChrome session={session(overrides)} host={host} />);
      expect(screen.queryByText(/ms$/)).not.toBeInTheDocument();
      expect(screen.getByText("UTF-8")).toBeInTheDocument();
      unmount();
    }
  });
});
