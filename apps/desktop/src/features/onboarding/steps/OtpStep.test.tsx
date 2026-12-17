import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { OtpStep } from "./OtpStep";

function setup(props: Partial<Parameters<typeof OtpStep>[0]> = {}) {
  const handlers = { onVerify: vi.fn(), onChangeEmail: vi.fn(), onResend: vi.fn() };
  render(<OtpStep busy={null} feedback={null} {...handlers} {...props} />);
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
