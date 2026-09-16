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
      { id: "session-1", title: "prod-web", status: "connecting" },
    ]);
    expect(result.current.activeId).toBe("session-1");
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
