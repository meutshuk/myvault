import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Field, TextField } from "./Field";

describe("Field", () => {
  it("names the control inside it with its label", () => {
    render(
      <Field label="Source format" htmlFor="format">
        <select id="format">
          <option>Bitwarden</option>
        </select>
      </Field>,
    );
    expect(screen.getByLabelText("Source format")).toBe(screen.getByRole("combobox"));
  });

  it("shows a hint under the control", () => {
    render(
      <Field label="Passphrase" htmlFor="pass" hint="Chosen when you made the backup." hintId="pass-hint">
        <input id="pass" />
      </Field>,
    );
    expect(screen.getByText("Chosen when you made the backup.")).toHaveAttribute("id", "pass-hint");
  });
});

describe("TextField", () => {
  it("wires its label to the input and styles it as .input", () => {
    render(<TextField id="sync-email" label="Email" type="email" defaultValue="alex@northstar.dev" />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("id", "sync-email");
    expect(input).toHaveAttribute("type", "email");
    expect(input).toHaveAttribute("class", "input");
    expect(input).toHaveValue("alex@northstar.dev");
  });

  it("passes input events and attributes through", () => {
    const onChange = vi.fn();
    render(<TextField id="code" label="Verification code" inputMode="numeric" maxLength={6} onChange={onChange} />);
    const input = screen.getByLabelText("Verification code");
    expect(input).toHaveAttribute("maxlength", "6");
    expect(input).toHaveAttribute("inputmode", "numeric");
    fireEvent.change(input, { target: { value: "123456" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("describes the input by its hint, so a screen reader reads both", () => {
    render(<TextField id="hint" label="Password hint" hint="A memory trigger, not your password" />);
    const input = screen.getByLabelText("Password hint");
    expect(input).toHaveAccessibleDescription("A memory trigger, not your password");
  });

  it("points at no description when there is no hint", () => {
    render(<TextField id="plain" label="Name" />);
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-describedby");
  });
});
