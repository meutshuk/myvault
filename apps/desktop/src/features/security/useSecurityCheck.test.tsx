import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import type { ItemIndexEntry, SecurityCheck } from "../../lib/ipc";
import { ToastContext } from "../../lib/toast";
import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { useSecurityCheck } from "./useSecurityCheck";

const ITEMS: ItemIndexEntry[] = [
  { id: "a", name: "Streamly", item_type: "login", username: null, updated_at: "2026-12-01T10:00:00Z" },
];

const found = (leak_check: SecurityCheck["leak_check"] = null): SecurityCheck => ({
  checked: 1,
  problems: {},
  ignored: 0,
  leak_check,
});
const DUE = found({ checked_at: null, due: true });
const DONE = found({ checked_at: 1_800_000_000, due: false });

const say = vi.fn();
const onChanged = vi.fn().mockResolvedValue(undefined);

function open(revision = 1) {
  const wrapper = ({ children }: { children: ReactNode }) => <ToastContext value={say}>{children}</ToastContext>;
  return renderHook((props: { revision: number }) => useSecurityCheck(ITEMS, props.revision, onChanged), {
    initialProps: { revision },
    wrapper,
  });
}

beforeEach(() => {
  resetFakeApi();
  say.mockClear();
  onChanged.mockClear();
  fakeApi.securityCheck.mockResolvedValue(found());
});

describe("useSecurityCheck", () => {
  it("waits for the vault, and looks again whenever it was read", async () => {
    const { rerender, result } = open(0);
    expect(fakeApi.securityCheck).not.toHaveBeenCalled();
    rerender({ revision: 1 });
    await waitFor(() => expect(result.current.check?.checked).toBe(1));
    rerender({ revision: 2 });
    await waitFor(() => expect(fakeApi.securityCheck).toHaveBeenCalledTimes(2));
    expect(result.current.nameOf("a")).toBe("Streamly");
  });

  it("asks nobody about leaks while the leak check is off", async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.check).not.toBeNull());
    expect(fakeApi.leakCheckRun).not.toHaveBeenCalled();
  });

  it("asks about new passwords by itself once it is on", async () => {
    fakeApi.securityCheck.mockResolvedValueOnce(DUE).mockResolvedValue(DONE);
    const { result } = open();
    await waitFor(() => expect(result.current.check).toEqual(DONE));
    expect(fakeApi.leakCheckRun).toHaveBeenCalledExactlyOnceWith(false);
    expect(result.current.leaks).toBe("idle");
  });

  it("does not try again by itself after a failure", async () => {
    fakeApi.securityCheck.mockResolvedValue(DUE);
    fakeApi.leakCheckRun.mockRejectedValue("could not reach the leak service");
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.leaks).toBe("failed"));
    rerender({ revision: 2 });
    await waitFor(() => expect(fakeApi.securityCheck).toHaveBeenCalledTimes(2));
    expect(fakeApi.leakCheckRun).toHaveBeenCalledTimes(1);

    fakeApi.leakCheckRun.mockResolvedValue(undefined);
    fakeApi.securityCheck.mockResolvedValue(DONE);
    act(() => result.current.checkLeaksAgain());
    expect(result.current.leaks).toBe("checking");
    await waitFor(() => expect(result.current.leaks).toBe("idle"));
    expect(fakeApi.leakCheckRun).toHaveBeenLastCalledWith(true);
  });

  it("turns the leak check on and off", async () => {
    const { result } = open();
    await waitFor(() => expect(result.current.check).not.toBeNull());
    fakeApi.securityCheck.mockResolvedValueOnce(DUE).mockResolvedValue(DONE);
    act(() => result.current.turnOnLeaks());
    await waitFor(() => expect(result.current.check).toEqual(DONE));
    expect(fakeApi.leakCheckSet).toHaveBeenLastCalledWith(true);

    fakeApi.securityCheck.mockResolvedValue(found());
    act(() => result.current.turnOffLeaks());
    await waitFor(() => expect(result.current.check?.leak_check).toBeNull());
    expect(fakeApi.leakCheckSet).toHaveBeenLastCalledWith(false);
  });

  it("ignores a warning, with a way to take it back", async () => {
    const { result } = open();
    act(() => result.current.ignore("a", "Streamly", "weak"));
    await waitFor(() => expect(say).toHaveBeenCalledWith("Ignored for Streamly.", expect.any(Function)));
    expect(fakeApi.problemIgnore).toHaveBeenLastCalledWith("a", "weak", true);
    expect(onChanged).toHaveBeenCalledTimes(1);

    act(() => say.mock.calls[0][1]());
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect(fakeApi.problemIgnore).toHaveBeenLastCalledWith("a", "weak", false);
  });

  it("says so when something did not work", async () => {
    fakeApi.securityCheck.mockRejectedValue("storage error");
    fakeApi.problemIgnore.mockRejectedValue("item not found");
    const { result } = open();
    await waitFor(() => expect(result.current.error).toBe("storage error"));
    act(() => result.current.ignore("a", "Streamly", "weak"));
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith("Couldn’t ignore the warning for Streamly: item not found."),
    );
  });
});
