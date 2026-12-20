import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let completed: ((report: unknown) => void) | undefined;

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return {
    ...actual,
    api: fakeApi,
    onSyncCompleted: vi.fn((handler: (report: unknown) => void) => {
      completed = handler;
      return Promise.resolve(() => {});
    }),
    onSyncFailed: vi.fn().mockResolvedValue(() => {}),
  };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { useSyncStatus } from "./useSyncStatus";

const report = (overrides: Record<string, number> = {}) => ({
  pushed: 0,
  pulled: 0,
  conflicts: 0,
  attachments_blocked: 0,
  attachments_missing: 0,
  ...overrides,
});

beforeEach(() => {
  resetFakeApi();
  completed = undefined;
});

describe("useSyncStatus", () => {
  it("starts with no files held back", () => {
    const { result } = renderHook(() => useSyncStatus());
    expect(result.current.attachmentsBlocked).toBe(0);
    expect(result.current.attachmentsMissing).toBe(0);
  });

  it("remembers how many files the last manual sync could not upload", async () => {
    fakeApi.syncNow.mockResolvedValue(report({ attachments_blocked: 2, attachments_missing: 1 }));
    const { result } = renderHook(() => useSyncStatus());

    await act(async () => {
      await result.current.syncNow();
    });

    expect(result.current.attachmentsBlocked).toBe(2);
    expect(result.current.attachmentsMissing).toBe(1);
    expect(result.current.error).toBeNull();
  });

  it("takes the counts from a background sync too, and clears them once the files are through", async () => {
    const { result } = renderHook(() => useSyncStatus());
    await vi.waitFor(() => expect(completed).toBeDefined());

    act(() => completed?.(report({ attachments_blocked: 3 })));
    expect(result.current.attachmentsBlocked).toBe(3);

    act(() => completed?.(report()));
    expect(result.current.attachmentsBlocked).toBe(0);
  });

  it("keeps the last counts when a sync fails", async () => {
    fakeApi.syncNow.mockResolvedValueOnce(report({ attachments_blocked: 2 })).mockRejectedValueOnce("offline");
    const { result } = renderHook(() => useSyncStatus());

    await act(async () => {
      await result.current.syncNow();
    });
    await act(async () => {
      await result.current.syncNow();
    });

    expect(result.current.error).toBe("offline");
    expect(result.current.attachmentsBlocked).toBe(2);
  });

  it("copes with a sync that returns no report", async () => {
    fakeApi.syncNow.mockResolvedValue(undefined);
    const { result } = renderHook(() => useSyncStatus());

    await act(async () => {
      await result.current.syncNow();
    });

    expect(result.current.attachmentsBlocked).toBe(0);
  });
});
