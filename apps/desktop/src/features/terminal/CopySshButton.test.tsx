import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { CopySshButton } from "./CopySshButton";

beforeEach(() => {
  resetFakeApi();
  vi.useFakeTimers();
});

afterEach(() => vi.useRealTimers());

describe("CopySshButton", () => {
  it("asks the Rust core to copy the host's connect command", async () => {
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    render(<CopySshButton hostId="h1" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy SSH" }));
    });

    expect(fakeApi.itemCopyField).toHaveBeenCalledTimes(1);
    expect(fakeApi.itemCopyField).toHaveBeenCalledWith("h1", "connect_command");
  });

  it("never writes to the webview clipboard", async () => {
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    render(<CopySshButton hostId="h1" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy SSH" }));
    });

    expect(writeText).not.toHaveBeenCalled();
  });

  it("says Copied for a moment, then goes back to Copy SSH", async () => {
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    render(<CopySshButton hostId="h1" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy SSH" }));
    });
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("The SSH command was copied.");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("button", { name: "Copy SSH" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("says when the copy failed", async () => {
    fakeApi.itemCopyField.mockRejectedValue("the clipboard is busy");
    render(<CopySshButton hostId="h1" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy SSH" }));
    });

    expect(screen.getByRole("button", { name: "Couldn’t copy" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("could not be copied");
  });

  it("restarts the wait when it is clicked again, and clears its timer on unmount", async () => {
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    const { unmount } = render(<CopySshButton hostId="h1" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy SSH" }));
    });
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copied" }));
    });
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    // Three seconds in, but the second click moved the end to four.
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
