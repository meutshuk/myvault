import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OtpStep } from "./OtpStep";

function setup(props: Partial<Parameters<typeof OtpStep>[0]> = {}) {
  const handlers = { onVerify: vi.fn(), onChangeEmail: vi.fn(), onResend: vi.fn() };
  render(<OtpStep sentAt={Date.now()} busy={null} feedback={null} {...handlers} {...props} />);
  return { ...handlers, input: screen.getByLabelText(/verification code/i) as HTMLInputElement };
}

describe("OtpStep", () => {
  it("keeps only digits, at most six, and waits for all six before verifying", () => {
    const { input, onVerify } = setup();
    fireEvent.change(input, { target: { value: "12ab34" } });
    expect(input.value).toBe("1234");
    expect(onVerify).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /verify code/i })).toBeDisabled();
  });

  it("verifies on the sixth digit without a click", () => {
    const { input, onVerify } = setup();
    fireEvent.change(input, { target: { value: "123456" } });
    expect(onVerify).toHaveBeenCalledTimes(1);
    expect(onVerify).toHaveBeenCalledWith("123456");
  });

  it("verifies when the form is sent with a full code", () => {
    const { input, onVerify } = setup();
    fireEvent.change(input, { target: { value: "654321" } });
    onVerify.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /verify code/i }));
    expect(onVerify).toHaveBeenCalledWith("654321");
  });

  it("fills the visible cells as digits are typed", () => {
    const { input } = setup();
    fireEvent.change(input, { target: { value: "12" } });
    const cells = [...document.querySelectorAll(".otp-cell")];
    expect(cells.map((cell) => cell.textContent)).toEqual(["1", "2", "", "", "", ""]);
    expect(cells[2]).toHaveClass("is-active");
    expect(cells[1]).toHaveClass("is-filled");
  });

  it("goes back to the email, or asks for a fresh code", () => {
    const { onChangeEmail, onResend } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Change email" }));
    fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    expect(onChangeEmail).toHaveBeenCalledTimes(1);
    expect(onResend).toHaveBeenCalledTimes(1);
  });

  it("cannot ask for another code while one is being sent", () => {
    setup({ busy: "code" });
    expect(screen.getByRole("button", { name: "Resend code" })).toBeDisabled();
  });

  it("says it is verifying, and shows the feedback passed in", () => {
    setup({ busy: "verify", feedback: <p role="alert">That code is not right.</p> });
    expect(screen.getByRole("button", { name: /verifying/i })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("That code is not right.");
  });
});

describe("OtpStep code expiry", () => {
  const START = new Date("2026-12-17T10:00:00Z").getTime();

  afterEach(() => vi.useRealTimers());

  function withClock() {
    vi.useFakeTimers();
    vi.setSystemTime(START);
  }

  const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it("starts at ten minutes for a code that was just sent", () => {
    withClock();
    setup({ sentAt: START });
    expect(screen.getByText("Code expires in 10:00")).toBeInTheDocument();
  });

  it("counts down once a second", () => {
    withClock();
    setup({ sentAt: START });

    tick(1000);
    expect(screen.getByText("Code expires in 9:59")).toBeInTheDocument();
    tick(59_000);
    expect(screen.getByText("Code expires in 9:00")).toBeInTheDocument();
    tick(8 * 60_000 + 55_000);
    expect(screen.getByText("Code expires in 0:05")).toBeInTheDocument();
  });

  it("counts from when the code was sent, not from when the step appeared", () => {
    withClock();
    setup({ sentAt: START - 90_000 });
    expect(screen.getByText("Code expires in 8:30")).toBeInTheDocument();
  });

  it("says the code has expired at zero, once, and stops counting", () => {
    withClock();
    setup({ sentAt: START });
    // The timer is not a live region; the separate status is what gets announced.
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    tick(10 * 60_000);
    expect(screen.getByText("This code has expired. Send a new one.")).toHaveClass("is-expired");
    expect(screen.queryByText(/code expires in/i)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("The verification code has expired.");

    tick(5_000);
    expect(screen.getByText("This code has expired. Send a new one.")).toBeInTheDocument();
  });

  it("still lets the person try a code the clock says has expired", () => {
    // The server decides. A wrong clock on this computer must not lock out a valid code.
    withClock();
    const { input, onVerify } = setup({ sentAt: START });
    tick(11 * 60_000);
    fireEvent.change(input, { target: { value: "123456" } });
    expect(onVerify).toHaveBeenCalledWith("123456");
    expect(screen.getByRole("button", { name: /verify code/i })).toBeEnabled();
  });

  it("starts again at ten minutes when a new code is sent", () => {
    withClock();
    const handlers = { onVerify: vi.fn(), onChangeEmail: vi.fn(), onResend: vi.fn() };
    const { rerender } = render(<OtpStep sentAt={START} busy={null} feedback={null} {...handlers} />);
    tick(10 * 60_000);
    expect(screen.getByText(/this code has expired/i)).toBeInTheDocument();

    rerender(<OtpStep sentAt={Date.now()} busy={null} feedback={null} {...handlers} />);
    expect(screen.getByText("Code expires in 10:00")).toBeInTheDocument();
    tick(1000);
    expect(screen.getByText("Code expires in 9:59")).toBeInTheDocument();
  });

  it("never shows more than ten minutes, even for a send time just ahead of the clock", () => {
    withClock();
    setup({ sentAt: START + 800 });
    expect(screen.getByText("Code expires in 10:00")).toBeInTheDocument();
  });

  it("keeps the rest of the step as it was while the clock runs", () => {
    withClock();
    const { input } = setup({ sentAt: START });
    fireEvent.change(input, { target: { value: "12" } });
    tick(30_000);
    expect(input.value).toBe("12");
    expect(screen.getByRole("button", { name: "Resend code" })).toBeEnabled();
  });

  it("clears its timer when the step goes away", () => {
    withClock();
    const set = vi.spyOn(window, "setInterval");
    const clear = vi.spyOn(window, "clearInterval");
    const handlers = { onVerify: vi.fn(), onChangeEmail: vi.fn(), onResend: vi.fn() };
    const { unmount } = render(<OtpStep sentAt={START} busy={null} feedback={null} {...handlers} />);

    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(expect.any(Function), 1000);
    const timer = set.mock.results[0].value;
    expect(clear).not.toHaveBeenCalled();

    unmount();
    expect(clear).toHaveBeenCalledWith(timer);
  });

  it("sets one timer for the whole step, however long it runs", () => {
    withClock();
    const set = vi.spyOn(window, "setInterval");
    setup({ sentAt: START });
    tick(60_000);
    expect(set).toHaveBeenCalledTimes(1);
  });
});
