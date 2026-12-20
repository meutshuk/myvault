import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CreatePasswordStep } from "./CreatePasswordStep";

function setup(props: Partial<Parameters<typeof CreatePasswordStep>[0]> = {}) {
  const onSubmit = vi.fn();
  render(<CreatePasswordStep email="  me@example.com " busy={null} feedback={null} onSubmit={onSubmit} {...props} />);
  const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  return {
    onSubmit,
    password: (value: string) => type(/^master password$/i, value),
    confirm: (value: string) => type(/^confirm master password$/i, value),
    hint: (value: string) => type(/password hint/i, value),
    submit: () => screen.getByRole("button", { name: /create encrypted vault|creating vault/i }),
  };
}

describe("CreatePasswordStep", () => {
  it("names the verified email", () => {
    setup();
    expect(screen.getByText("Email verified: me@example.com")).toBeInTheDocument();
  });

  it("stays disabled until the password is long enough and confirmed", () => {
    const { password, confirm, submit } = setup();
    expect(submit()).toBeDisabled();
    password("short");
    confirm("short");
    expect(submit()).toBeDisabled();
    password("longenoughpassword");
    expect(submit()).toBeDisabled();
    confirm("longenoughpassword");
    expect(submit()).toBeEnabled();
  });

  it("explains why it is not ready", () => {
    const { password, confirm } = setup();
    expect(screen.queryByText(/use at least 8 characters/i)).not.toBeInTheDocument();
    password("short");
    expect(screen.getByText(/use at least 8 characters/i)).toBeInTheDocument();
    password("longenoughpassword");
    confirm("different");
    expect(screen.getByText(/those passwords don't match yet/i)).toBeInTheDocument();
  });

  it("sends the password and the hint, and nothing before it is ready", () => {
    const { password, confirm, hint, onSubmit, submit } = setup();
    password("longenoughpassword");
    hint("my dog");
    fireEvent.submit(submit().closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
    confirm("longenoughpassword");
    fireEvent.click(submit());
    expect(onSubmit).toHaveBeenCalledWith("longenoughpassword", "my dog");
  });

  it("does not send again while the vault is being made", () => {
    const { password, confirm, onSubmit, submit } = setup({ busy: "connect" });
    password("longenoughpassword");
    confirm("longenoughpassword");
    expect(submit()).toHaveTextContent("Creating vault…");
    expect(submit()).toBeDisabled();
    fireEvent.submit(submit().closest("form")!);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
