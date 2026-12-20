import { renderHook, waitFor } from "@testing-library/react";

import { useItems } from "../../src/popup/hooks";

const send = vi.fn();
vi.mock("../../src/popup/ipc", () => ({ send: (message: unknown) => send(message) }));

afterEach(() => {
  vi.useRealTimers();
  send.mockReset();
});

describe("useItems", () => {
  it("shows items that arrive when a sync finishes while the popup is open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let synced = 1;
    let rows: { id: string }[] = [];
    send.mockImplementation(async (message: { type: string }) => {
      if (message.type === "list") return rows;
      if (message.type === "sync_status") return { lastSyncedAt: synced };
      return null;
    });
    const { result } = renderHook(() => useItems());
    await waitFor(() => expect(result.current.items).toEqual([]));
    rows = [{ id: "arrived" }];
    synced = 2;
    await vi.advanceTimersByTimeAsync(2100);
    await waitFor(() => expect(result.current.items).toEqual([{ id: "arrived" }]));
  });

  it("does not reload while nothing was synced", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    send.mockImplementation(async (message: { type: string }) => (message.type === "list" ? [] : { lastSyncedAt: 5 }));
    renderHook(() => useItems());
    await vi.advanceTimersByTimeAsync(7000);
    expect(send.mock.calls.filter(([m]) => (m as { type: string }).type === "list")).toHaveLength(1);
  });
});
