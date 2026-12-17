import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers: Record<string, (payload: never) => void> = {};

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  const capture = (key: string) => (handler: (payload: never) => void) => {
    handlers[key] = handler;
    return Promise.resolve(() => {});
  };
  return {
    ...actual,
    api: fakeApi,
    onSshOutput: capture("output"),
    onSshClosed: capture("closed"),
    onSshConnected: capture("connected"),
    onSshLatency: capture("latency"),
    onSshHostKeyUnknown: capture("unknown"),
    onSshHostKeyMismatch: capture("mismatch"),
    onVaultLocked: vi.fn().mockResolvedValue(() => {}),
    onMenu: vi.fn().mockResolvedValue(() => {}),
  };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import type { ItemIndexEntry } from "../../lib/ipc";
import { useSessions } from "./useSessions";

const host: ItemIndexEntry = {
  id: "host-1",
  item_type: "ssh_host",
  name: "prod-web",
  username: "deploy",
  updated_at: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  resetFakeApi();
  for (const key of Object.keys(handlers)) delete handlers[key];
});

describe("useSessions", () => {
  it("connects a host and activates its tab", async () => {
    fakeApi.sshConnect.mockResolvedValue("session-1");
    const { result } = renderHook(() => useSessions());

    await act(async () => {
      await result.current.connect(host);
    });

    expect(result.current.sessions).toEqual([
      expect.objectContaining({
        id: "session-1",
        hostId: "host-1",
        title: "prod-web",
        status: "connecting",
      }),
    ]);
    expect(result.current.sessions[0].startedAt).toEqual(expect.any(Number));
    expect(result.current.activeId).toBe("session-1");
  });

  it("remembers the terminal size reported by a resize", async () => {
    fakeApi.sshConnect.mockResolvedValue("session-1");
    const { result } = renderHook(() => useSessions());
    await act(async () => {
      await result.current.connect(host);
    });

    act(() => {
      result.current.resize("session-1", 120, 32);
    });

    expect(fakeApi.terminalResize).toHaveBeenCalledWith("session-1", 120, 32);
    expect(result.current.sessions[0]).toMatchObject({ cols: 120, rows: 32 });
  });

  it("reconnects a closed session to the same host", async () => {
    fakeApi.sshConnect.mockResolvedValueOnce("session-1").mockResolvedValueOnce("session-2");
    const { result } = renderHook(() => useSessions());
    await act(async () => {
      await result.current.connect(host);
    });
    act(() => {
      handlers.closed({ session_id: "session-1", reason: "connection reset" } as never);
    });

    await act(async () => {
      await result.current.reconnect("session-1");
    });

    expect(fakeApi.sshConnect).toHaveBeenLastCalledWith("host-1");
    expect(result.current.sessions).toEqual([
      expect.objectContaining({ id: "session-2", hostId: "host-1", status: "connecting" }),
    ]);
    expect(result.current.activeId).toBe("session-2");
  });

  it("marks a session open only once Rust reports the shell is ready", async () => {
    fakeApi.sshConnect.mockResolvedValue("session-1");
    const { result } = renderHook(() => useSessions());
    await act(async () => {
      await result.current.connect(host);
    });
    const requestedAt = result.current.sessions[0].startedAt;
    expect(result.current.sessions[0].status).toBe("connecting");

    vi.spyOn(Date, "now").mockReturnValue(requestedAt + 5_000);
    try {
      act(() => {
        handlers.connected({ session_id: "session-1" } as never);
      });
    } finally {
      vi.restoreAllMocks();
    }

    expect(result.current.sessions[0]).toMatchObject({ status: "open", startedAt: requestedAt + 5_000 });
  });

  it("keeps the latest round trip of an open session, and drops it when the session closes", async () => {
    fakeApi.sshConnect.mockResolvedValue("session-1");
    const { result } = renderHook(() => useSessions());
    await act(async () => {
      await result.current.connect(host);
    });

    // A check that arrives before the shell is open, or for another session, is not shown.
    act(() => {
      handlers.latency({ session_id: "session-1", millis: 99 } as never);
    });
    expect(result.current.sessions[0].latencyMs).toBeUndefined();

    act(() => {
      handlers.connected({ session_id: "session-1" } as never);
    });
    act(() => {
      handlers.latency({ session_id: "session-1", millis: 14 } as never);
      handlers.latency({ session_id: "other", millis: 500 } as never);
    });
    expect(result.current.sessions[0].latencyMs).toBe(14);

    act(() => {
      handlers.latency({ session_id: "session-1", millis: 17 } as never);
    });
    expect(result.current.sessions[0].latencyMs).toBe(17);

    act(() => {
      handlers.closed({ session_id: "session-1", reason: "connection reset" } as never);
    });
    expect(result.current.sessions[0]).toMatchObject({ status: "closed", latencyMs: undefined });
  });

  it("types into a session through the same write path as the keyboard", async () => {
    fakeApi.sshConnect.mockResolvedValue("session-1");
    const { result } = renderHook(() => useSessions());
    await act(async () => {
      await result.current.connect(host);
    });

    act(() => {
      result.current.write("session-1", new TextEncoder().encode("uptime\r"));
    });

    expect(fakeApi.terminalWrite).toHaveBeenCalledWith("session-1", btoa("uptime\r"));
  });

  it("records the close reason and clears closed tabs on demand", async () => {
    fakeApi.sshConnect.mockResolvedValue("session-1");
    const { result } = renderHook(() => useSessions());
    await act(async () => {
      await result.current.connect(host);
    });

    act(() => {
      handlers.closed({ session_id: "session-1", reason: "authentication failed" } as never);
    });

    expect(result.current.sessions[0]).toMatchObject({
      status: "closed",
      reason: "authentication failed",
    });

    act(() => {
      result.current.closeClosed();
    });
    expect(result.current.sessions).toHaveLength(0);
    expect(result.current.activeId).toBeNull();
  });

  it("buffers output until a terminal registers", async () => {
    fakeApi.sshConnect.mockResolvedValue("session-1");
    const { result } = renderHook(() => useSessions());
    await act(async () => {
      await result.current.connect(host);
    });

    act(() => {
      handlers.output({ session_id: "session-1", data: btoa("hello") } as never);
    });

    const received: Uint8Array[] = [];
    act(() => {
      result.current.registerWriter("session-1", (data) => received.push(data));
    });

    expect(received).toHaveLength(1);
    expect(new TextDecoder().decode(received[0])).toBe("hello");
  });

  it("queues a host-key prompt and resolves it", async () => {
    fakeApi.sshRespondHostkey.mockResolvedValue(undefined);
    const { result } = renderHook(() => useSessions());

    act(() => {
      handlers.unknown({
        session_id: "session-1",
        host: "10.0.0.5",
        port: 22,
        key_type: "ssh-ed25519",
        fingerprint: "SHA256:abc",
      } as never);
    });

    expect(result.current.hostKeyPrompt?.kind).toBe("unknown");

    await act(async () => {
      await result.current.respondHostKey(true, true);
    });

    expect(fakeApi.sshRespondHostkey).toHaveBeenCalledWith("session-1", true, true);
    expect(result.current.hostKeyPrompt).toBeNull();
  });
});
