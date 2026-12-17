import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PasswordField } from "./PasswordField";

function setup(props: Partial<Parameters<typeof PasswordField>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <PasswordField
      id="pw"
      label="Master password"
      value="hunter2"
      onChange={onChange}
      autoComplete="current-password"
      {...props}
    />,
  );
  return { onChange, input: screen.getByLabelText("Master password") as HTMLInputElement };
}

describe("PasswordField", () => {
  it("hides the password until asked, then shows and hides it again", () => {
    const { input } = setup();
    expect(input).toHaveAttribute("type", "password");
    const show = screen.getByRole("button", { name: "Show master password" });
    expect(show).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(show);
    expect(input).toHaveAttribute("type", "text");
    const hide = screen.getByRole("button", { name: "Hide master password" });
    expect(hide).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(hide);
    expect(input).toHaveAttribute("type", "password");
  });

  it("reports what is typed", () => {
    const { input, onChange } = setup();
    fireEvent.change(input, { target: { value: "hunter22" } });
    expect(onChange).toHaveBeenCalledWith("hunter22");
  });

  it("never lets a browser or spell checker keep the password", () => {
    const { input } = setup({ autoComplete: "new-password" });
    expect(input).toHaveAttribute("autocomplete", "new-password");
    expect(input).toHaveAttribute("spellcheck", "false");
  });

  it("shows a label action, such as a recovery link, beside the label", () => {
    setup({ labelAction: <a href="#recover">Forgot?</a> });
    expect(screen.getByRole("link", { name: "Forgot?" })).toBeInTheDocument();
  });

  it("warns while Caps Lock is on, and stops when it is off or the field is left", () => {
    const { input } = setup();
    expect(screen.queryByText("Caps Lock is on")).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "a", modifierCapsLock: true });
    expect(screen.getByRole("status")).toHaveTextContent("Caps Lock is on");

    fireEvent.keyUp(input, { key: "CapsLock", modifierCapsLock: false });
    expect(screen.queryByText("Caps Lock is on")).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "a", modifierCapsLock: true });
    fireEvent.blur(input);
    expect(screen.queryByText("Caps Lock is on")).not.toBeInTheDocument();
  });
});
