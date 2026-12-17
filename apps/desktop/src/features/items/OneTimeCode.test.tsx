import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { OneTimeCode } from "./OneTimeCode";

beforeEach(() => {
  resetFakeApi();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const code = (value: string, remaining: number, period = 30) => ({
  code: value,
  period,
  remaining_secs: remaining,
});

/** Lets the pending request settle, then moves the clock on. */
async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("OneTimeCode", () => {
  it("shows the code in groups with the seconds left", async () => {
    fakeApi.itemTotp.mockResolvedValue(code("287082", 12));
    render(<OneTimeCode id="l1" />);

    expect(screen.getByText(/making a code/i)).toBeInTheDocument();
    await tick(0);

    expect(screen.getByText("287 082")).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveAccessibleName("The code changes in 12 seconds");
    expect(fakeApi.itemTotp).toHaveBeenCalledWith("l1");
  });

  it("counts down on its own without asking again", async () => {
    fakeApi.itemTotp.mockResolvedValue(code("287082", 12));
    render(<OneTimeCode id="l1" />);
    await tick(0);

    await tick(5000);
    expect(screen.getByRole("timer")).toHaveAccessibleName("The code changes in 7 seconds");
    expect(fakeApi.itemTotp).toHaveBeenCalledTimes(1);
  });

  it("warns when the code is about to change", async () => {
    fakeApi.itemTotp.mockResolvedValue(code("287082", 8));
    render(<OneTimeCode id="l1" />);
    await tick(0);
    expect(screen.getByRole("timer")).not.toHaveClass("is-low");

    await tick(3000);
    expect(screen.getByRole("timer")).toHaveClass("is-low");
  });

  it("asks for the next code when the current one runs out", async () => {
    fakeApi.itemTotp
      .mockResolvedValueOnce(code("287082", 3))
      .mockResolvedValue(code("359152", 30));
    render(<OneTimeCode id="l1" />);
    await tick(0);
    expect(screen.getByText("287 082")).toBeInTheDocument();

    await tick(3000);
    expect(fakeApi.itemTotp).toHaveBeenCalledTimes(2);
    expect(screen.getByText("359 152")).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveAccessibleName("The code changes in 30 seconds");
  });

  it("shows the copy buttons only once there is a code", async () => {
    fakeApi.itemTotp.mockResolvedValue(code("287082", 12));
    render(<OneTimeCode id="l1" actions={<button type="button">Copy it</button>} />);
    expect(screen.queryByRole("button", { name: "Copy it" })).not.toBeInTheDocument();

    await tick(0);
    expect(screen.getByRole("button", { name: "Copy it" })).toBeInTheDocument();
  });

  it("stops asking once it is gone", async () => {
    fakeApi.itemTotp.mockResolvedValue(code("287082", 3));
    const { unmount } = render(<OneTimeCode id="l1" />);
    await tick(0);
    expect(fakeApi.itemTotp).toHaveBeenCalledTimes(1);

    unmount();
    await tick(120_000);
    expect(fakeApi.itemTotp).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not show a code that arrives after it was closed", async () => {
    let resolve: (value: ReturnType<typeof code>) => void = () => {};
    fakeApi.itemTotp.mockReturnValue(new Promise((done) => (resolve = done)));
    const { unmount } = render(<OneTimeCode id="l1" />);
    unmount();

    resolve(code("287082", 12));
    await tick(0);
    expect(screen.queryByText("287 082")).not.toBeInTheDocument();
  });

  it("says why there is no code and does not retry in a loop", async () => {
    fakeApi.itemTotp.mockRejectedValue("vault is locked");
    render(<OneTimeCode id="l1" actions={<button type="button">Copy it</button>} />);
    await tick(0);

    expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t make a code: vault is locked/i);
    expect(screen.queryByRole("button", { name: "Copy it" })).not.toBeInTheDocument();

    await tick(60_000);
    expect(fakeApi.itemTotp).toHaveBeenCalledTimes(1);
  });

  it("starts again for another login", async () => {
    fakeApi.itemTotp.mockResolvedValueOnce(code("111111", 30)).mockResolvedValueOnce(code("222222", 30));
    const { rerender } = render(<OneTimeCode id="l1" />);
    await tick(0);
    expect(screen.getByText("111 111")).toBeInTheDocument();

    rerender(<OneTimeCode key="l2" id="l2" />);
    await tick(0);
    expect(fakeApi.itemTotp).toHaveBeenLastCalledWith("l2");
    expect(screen.getByText("222 222")).toBeInTheDocument();
  });
});
