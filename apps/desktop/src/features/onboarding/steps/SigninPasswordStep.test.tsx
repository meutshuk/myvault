import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SigninPasswordStep } from "./SigninPasswordStep";

function setup(props: Partial<Parameters<typeof SigninPasswordStep>[0]> = {}) {
  const handlers = {
    onSubmit: vi.fn(),
    onSendHint: vi.fn(),
    onSwitchAccount: vi.fn(),
    onForgotPassword: vi.fn(),
  };
  render(<SigninPasswordStep busy={null} feedback={null} {...handlers} {...props} />);
  return {
    ...handlers,
    password: (value: string) =>
      fireEvent.change(screen.getByLabelText(/^master password$/i), { target: { value } }),
    unlock: () => screen.getByRole("button", { name: /unlock vault|unlocking/i }),
  };
}

describe("SigninPasswordStep", () => {
  it("cannot unlock without a password, then sends the one typed", () => {
    const { password, unlock, onSubmit } = setup();
    expect(unlock()).toBeDisabled();
    fireEvent.submit(unlock().closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
    password("correct horse");
    fireEvent.click(unlock());
    expect(onSubmit).toHaveBeenCalledWith("correct horse");
  });

  it("says it is unlocking and ignores a second send", () => {
    const { password, unlock, onSubmit } = setup({ busy: "connect" });
    password("correct horse");
    expect(unlock()).toHaveTextContent("Unlocking…");
    fireEvent.submit(unlock().closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("offers the hint, another account and the reset", () => {
    const { onSendHint, onSwitchAccount, onForgotPassword } = setup();
    fireEvent.click(screen.getByRole("button", { name: /send my password hint/i }));
    fireEvent.click(screen.getByRole("button", { name: /switch account/i }));
    fireEvent.click(screen.getByRole("button", { name: /forgot master password/i }));
    expect(onSendHint).toHaveBeenCalledTimes(1);
    expect(onSwitchAccount).toHaveBeenCalledTimes(1);
    expect(onForgotPassword).toHaveBeenCalledTimes(1);
  });

  it("will not ask for a hint while something else is running", () => {
    setup({ busy: "prelogin" });
    expect(screen.getByRole("button", { name: /send my password hint/i })).toBeDisabled();
  });
});
