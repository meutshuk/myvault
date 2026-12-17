import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { RecoveryFlow } from "./RecoveryFlow";

const OLD_KEY = "MV1-000G-40R4-0M30-E209-185G-R38E-1W81-24GK";
const NEW_KEY = "MV1-ZZZZ-1111-2222-3333-4444-5555-6666-7777";
const PASSWORD = "Arctic!Slate#2026";

function setup(props: Partial<React.ComponentProps<typeof RecoveryFlow>> = {}) {
  const handlers = { onUnlocked: vi.fn(), onLocked: vi.fn(), onCancel: vi.fn() };
  render(<RecoveryFlow initialEmail="owner@example.com" {...handlers} {...props} />);
  return handlers;
}

const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** Past the warning, with the key entered and checked, on the new password form. */
async function toPasswordStep() {
  fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
  type(/^recovery key$/i, OLD_KEY);
  fireEvent.click(screen.getByRole("button", { name: /check recovery key/i }));
  await screen.findByRole("heading", { name: /choose a new master password/i });
}

function fillPasswords(password = PASSWORD, confirm = PASSWORD) {
  type(/^new master password$/i, password);
  type(/^confirm new master password$/i, confirm);
}

async function toKitStep() {
  await toPasswordStep();
  fillPasswords();
  fireEvent.click(screen.getByRole("button", { name: /reset master password/i }));
  await screen.findByRole("heading", { name: /save your new recovery kit/i });
}

beforeEach(() => {
  resetFakeApi();
  fakeApi.recoveryCheck.mockResolvedValue(undefined);
  fakeApi.recoveryComplete.mockResolvedValue(NEW_KEY);
  fakeApi.recoveryCancel.mockResolvedValue(undefined);
  fakeApi.recoveryKitSave.mockResolvedValue(true);
  fakeApi.recoveryKeyActivate.mockResolvedValue(undefined);
});

describe("RecoveryFlow", () => {
  it("starts with what a reset costs, and sends nothing", () => {
    setup();
    expect(screen.getByRole("heading", { name: /reset your master password/i })).toBeInTheDocument();
    expect(screen.getByText(/last resort/i)).toBeInTheDocument();
    expect(screen.getByText(/signs out all your other devices/i)).toBeInTheDocument();
    expect(screen.getByText(/replaces your recovery kit/i)).toBeInTheDocument();
    expect(fakeApi.recoveryCheck).not.toHaveBeenCalled();
    expect(fakeApi.recoveryComplete).not.toHaveBeenCalled();
  });

  it("backing out of the warning changes nothing and goes back", async () => {
    const { onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: /back to sign in/i }));
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
    expect(fakeApi.recoveryCheck).not.toHaveBeenCalled();
  });

  it("asks for the email and the key, with the email filled in where it is known", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
    expect(screen.getByLabelText(/account email/i)).toHaveValue("owner@example.com");
    expect(screen.getByLabelText(/^recovery key$/i)).toHaveValue("");
    expect(screen.getByRole("button", { name: /check recovery key/i })).toBeDisabled();
  });

  it("hands the key to the core exactly as typed, and only once", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
    type(/^recovery key$/i, "  mv1 000g 40r4  ");
    fireEvent.click(screen.getByRole("button", { name: /check recovery key/i }));
    await screen.findByRole("heading", { name: /choose a new master password/i });

    // The core is left to read it: loose typing is its job, not the page's.
    expect(fakeApi.recoveryCheck).toHaveBeenCalledTimes(1);
    expect(fakeApi.recoveryCheck).toHaveBeenCalledWith("owner@example.com", "  mv1 000g 40r4  ");
    // And the page does not hold on to it.
    expect(screen.queryByLabelText(/^recovery key$/i)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("40r4");
  });

  it("checks the key when Enter is pressed in its field, instead of adding a line", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
    type(/^recovery key$/i, OLD_KEY);
    fireEvent.keyDown(screen.getByLabelText(/^recovery key$/i), { key: "Enter" });

    await screen.findByRole("heading", { name: /choose a new master password/i });
    expect(fakeApi.recoveryCheck).toHaveBeenCalledWith("owner@example.com", OLD_KEY);
  });

  it("says the same thing whichever way the key was wrong", async () => {
    for (const failure of ["invalid recovery key", "invalid input"]) {
      resetFakeApi();
      fakeApi.recoveryCheck.mockRejectedValue(failure);
      const { unmount } = render(
        <RecoveryFlow initialEmail="owner@example.com" onUnlocked={() => {}} onLocked={() => {}} onCancel={() => {}} />,
      );
      fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
      type(/^recovery key$/i, OLD_KEY);
      fireEvent.click(screen.getByRole("button", { name: /check recovery key/i }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/email and recovery key don.t match/i);
      // It does not say which of the two, or whether the account exists.
      expect(alert).not.toHaveTextContent(/no account|unknown|not found/i);
      // Still on the key step, with what was typed kept for a fix.
      expect(screen.getByLabelText(/^recovery key$/i)).toHaveValue(OLD_KEY);
      expect(fakeApi.recoveryComplete).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("explains a vault already on the device that is not the account's", async () => {
    fakeApi.recoveryCheck.mockRejectedValue("this account belongs to a different vault on this device");
    setup();
    fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
    type(/^recovery key$/i, OLD_KEY);
    fireEvent.click(screen.getByRole("button", { name: /check recovery key/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/different vault/i);
  });

  it("needs a matching password of a sensible length before it will reset", async () => {
    setup();
    await toPasswordStep();
    const reset = screen.getByRole("button", { name: /reset master password/i });
    expect(reset).toBeDisabled();

    fillPasswords("short", "short");
    expect(reset).toBeDisabled();
    expect(screen.getByText(/at least 8 characters/i)).toBeInTheDocument();

    fillPasswords(PASSWORD, "Something!Else#1");
    expect(reset).toBeDisabled();
    expect(screen.getByText(/don.t match yet/i)).toBeInTheDocument();

    fillPasswords();
    expect(reset).toBeEnabled();
  });

  it("calls the core in order, and ends on the new kit, which cannot be skipped", async () => {
    const { onUnlocked } = setup();
    await toKitStep();

    expect(fakeApi.recoveryComplete).toHaveBeenCalledWith(PASSWORD);
    expect(fakeApi.recoveryCheck.mock.invocationCallOrder[0]).toBeLessThan(
      fakeApi.recoveryComplete.mock.invocationCallOrder[0],
    );

    // The new key is shown, the old one is not, and neither password stays on the page.
    expect(screen.getByText(NEW_KEY)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(OLD_KEY);
    expect(screen.queryByLabelText(/new master password/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^cancel$/i })).not.toBeInTheDocument();

    // The vault stays closed until the kit has been saved and confirmed.
    const open = screen.getByRole("button", { name: /open my vault/i });
    expect(open).toBeDisabled();
    fireEvent.click(open);
    expect(onUnlocked).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /download recovery kit/i }));
    await screen.findByRole("status");
    expect(open).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /saved my recovery kit/i }));
    fireEvent.click(open);

    await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
    expect(fakeApi.recoveryKitSave.mock.invocationCallOrder[0]).toBeLessThan(
      fakeApi.recoveryKeyActivate.mock.invocationCallOrder[0],
    );
  });

  it("shows three steps of progress after the warning, ending on the kit", async () => {
    setup();
    expect(screen.queryByRole("list", { name: /password reset/i })).not.toBeInTheDocument();
    await toPasswordStep();
    const steps = screen.getByRole("list", { name: /password reset/i });
    expect(steps.querySelectorAll("li")).toHaveLength(3);
    expect(screen.getByText(/step 2 of 3/i)).toBeInTheDocument();
  });

  it("goes back to the key when it turns out to be spent, and says so", async () => {
    fakeApi.recoveryComplete.mockRejectedValue("invalid recovery key");
    setup();
    await toPasswordStep();
    fillPasswords();
    fireEvent.click(screen.getByRole("button", { name: /reset master password/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/no longer works/i);
    expect(screen.getByRole("heading", { name: /enter your recovery key/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/^recovery key$/i)).toHaveValue("");
    // The password just chosen is not kept around for the next attempt.
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it("goes back to the key when the core has forgotten it", async () => {
    fakeApi.recoveryComplete.mockRejectedValue("invalid input");
    setup();
    await toPasswordStep();
    fillPasswords();
    fireEvent.click(screen.getByRole("button", { name: /reset master password/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/took too long/i);
    expect(screen.getByRole("heading", { name: /enter your recovery key/i })).toBeInTheDocument();
  });

  it("stays on the password step when the connection drops, ready to try again", async () => {
    fakeApi.recoveryComplete.mockRejectedValueOnce("could not reach the sync server");
    setup();
    await toPasswordStep();
    fillPasswords();
    fireEvent.click(screen.getByRole("button", { name: /reset master password/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn.t reach the server/i);
    expect(screen.getByRole("heading", { name: /choose a new master password/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/^new master password$/i)).toHaveValue(PASSWORD);

    fireEvent.click(screen.getByRole("button", { name: /reset master password/i }));
    await screen.findByRole("heading", { name: /save your new recovery kit/i });
    expect(fakeApi.recoveryComplete).toHaveBeenCalledTimes(2);
  });

  it("cancelling mid-way tells the core to forget the key", async () => {
    const { onCancel } = setup();
    await toPasswordStep();
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));

    await waitFor(() => expect(onCancel).toHaveBeenCalled());
    expect(fakeApi.recoveryCancel).toHaveBeenCalledTimes(1);
    expect(fakeApi.recoveryComplete).not.toHaveBeenCalled();
  });

  it("still backs out if the core cannot be told", async () => {
    fakeApi.recoveryCancel.mockRejectedValue("something went wrong");
    const { onCancel } = setup();
    await toPasswordStep();
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it("sends the person to unlock when the vault locks before the new kit is saved", async () => {
    fakeApi.recoveryKeyActivate.mockRejectedValue("vault is locked");
    const { onLocked, onUnlocked } = setup();
    await toKitStep();

    fireEvent.click(screen.getByRole("button", { name: /download recovery kit/i }));
    await screen.findByRole("status");
    fireEvent.click(screen.getByRole("checkbox", { name: /saved my recovery kit/i }));
    fireEvent.click(screen.getByRole("button", { name: /open my vault/i }));

    // The old kit is already spent, so the notice must not claim it still works.
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/old recovery kit no longer works/i);
    expect(alert).not.toHaveTextContent(/still works/i);
    expect(screen.queryByText(NEW_KEY)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /unlock vault/i }));
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it("opens the vault when the new key timed out, and points to Settings", async () => {
    fakeApi.recoveryKeyActivate.mockRejectedValue("invalid input");
    const { onUnlocked } = setup();
    await toKitStep();

    fireEvent.click(screen.getByRole("button", { name: /download recovery kit/i }));
    await screen.findByRole("status");
    fireEvent.click(screen.getByRole("checkbox", { name: /saved my recovery kit/i }));
    fireEvent.click(screen.getByRole("button", { name: /open my vault/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/make a new one in settings/i);
    fireEvent.click(screen.getByRole("button", { name: /^continue$/i }));
    expect(onUnlocked).toHaveBeenCalledTimes(1);
  });
});
