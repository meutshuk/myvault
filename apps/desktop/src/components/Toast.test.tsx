import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { couldNot, useSay } from "../lib/toast";
import { ToastProvider } from "./Toast";

function Speaker({ undo }: { undo?: () => void }) {
  const say = useSay();
  return (
    <>
      <button onClick={() => say("GitHub moved to Trash.", undo)}>trash</button>
      <button onClick={() => say("Password copied.")}>copy</button>
    </>
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("ToastProvider", () => {
  it("announces a message in a region that is always there, and takes it away again", () => {
    render(<Speaker />, { wrapper: ToastProvider });
    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();
    press("copy");
    expect(region).toHaveTextContent("Password copied.");
    act(() => void vi.advanceTimersByTime(4000));
    expect(region).toBeEmptyDOMElement();
  });

  it("gives longer to decide about Undo, and undoes only once", () => {
    const undo = vi.fn();
    render(<Speaker undo={undo} />, { wrapper: ToastProvider });
    press("trash");
    act(() => void vi.advanceTimersByTime(7000));
    press("Undo");
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("shows one message at a time, each for its full time", () => {
    render(<Speaker undo={() => {}} />, { wrapper: ToastProvider });
    press("trash");
    act(() => void vi.advanceTimersByTime(7000));
    press("copy");
    expect(screen.getByRole("status")).toHaveTextContent(/^Password copied\.$/);
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByRole("status")).toHaveTextContent("Password copied.");
  });
});

describe("couldNot", () => {
  it("makes one sentence of what failed and why", () => {
    expect(couldNot("restore GitHub", "item not found")).toBe("Couldn’t restore GitHub: item not found.");
    expect(couldNot("copy", new Error("vault is locked."))).toBe("Couldn’t copy: vault is locked.");
  });
});
