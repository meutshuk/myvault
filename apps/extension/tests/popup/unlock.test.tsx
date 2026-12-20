import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { IpcError } from "../../src/popup/ipc";
import { Unlock } from "../../src/popup/screens/Unlock";

const send = vi.fn();
vi.mock("../../src/popup/ipc", async (original) => ({
  ...(await original<typeof import("../../src/popup/ipc")>()),
  send: (message: unknown) => send(message),
}));

const sync = { syncing: false, lastSyncedAt: null, pending: 0, offline: false };
const signedOut = { state: "signed_out" as const, email: null, sync };
const locked = { state: "locked" as const, email: "me@example.com", sync };

beforeEach(() => {
  send.mockReset();
  send.mockImplementation(async (message: { type: string }) => {
    if (message.type === "get_settings") return { autoLockMinutes: 15 };
    return null;
  });
});

describe("first sign-in", () => {
  it("asks for email and master password, and signs in", async () => {
    const onChange = vi.fn();
    render(<Unlock status={signedOut} onChange={onChange} />);
    expect(screen.getByRole("heading", { name: "Sign in to unlock" })).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Sign in" });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: " me@example.com " } });
    fireEvent.change(screen.getByLabelText("Master password"), { target: { value: "correct horse" } });
    fireEvent.click(submit);

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith({ type: "sign_in", email: "me@example.com", password: "correct horse" });
    expect(screen.getByLabelText("Master password")).toHaveValue(""); // not kept in the popup
  });

  it("shows the auto-lock setting in the footer", async () => {
    render(<Unlock status={signedOut} onChange={() => {}} />);
    expect(await screen.findByText("Auto-lock: 15m")).toBeInTheDocument();
  });

  it("shows a clear error and keeps the form usable when sign-in fails", async () => {
    send.mockImplementation(async (message: { type: string }) => {
      if (message.type === "sign_in") throw new IpcError("invalid_credentials");
      return { autoLockMinutes: 15 };
    });
    const onChange = vi.fn();
    render(<Unlock status={signedOut} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "me@example.com" } });
    fireEvent.change(screen.getByLabelText("Master password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That email and password don't match");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  it("explains when the server cannot be reached", async () => {
    send.mockImplementation(async (message: { type: string }) => {
      if (message.type === "sign_in") throw new IpcError("network");
      return { autoLockMinutes: 15 };
    });
    render(<Unlock status={signedOut} onChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "me@example.com" } });
    fireEvent.change(screen.getByLabelText("Master password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the sync server");
  });
});

describe("returning unlock", () => {
  it("shows the account and asks only for the password", async () => {
    const onChange = vi.fn();
    render(<Unlock status={locked} onChange={onChange} />);
    expect(screen.getByText("me@example.com")).toBeInTheDocument();
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Master password"), { target: { value: "pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock vault" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith({ type: "unlock", password: "pw" });
  });

  it("unlocks with Enter", async () => {
    const onChange = vi.fn();
    render(<Unlock status={locked} onChange={onChange} />);
    const input = screen.getByLabelText("Master password");
    fireEvent.change(input, { target: { value: "pw" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it("says the password is wrong without leaving the screen", async () => {
    send.mockImplementation(async (message: { type: string }) => {
      if (message.type === "unlock") throw new IpcError("wrong_password");
      return { autoLockMinutes: 15 };
    });
    render(<Unlock status={locked} onChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Master password"), { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock vault" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That master password is wrong.");
  });

  it("'Not you?' removes the account from this browser", async () => {
    const onChange = vi.fn();
    render(<Unlock status={locked} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Not you? Sign out" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith({ type: "sign_out" });
  });
});
