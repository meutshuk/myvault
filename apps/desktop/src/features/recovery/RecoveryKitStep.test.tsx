import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { RecoveryKitStep } from "./RecoveryKitStep";

const KEY = "MV1-000G-40R4-0M30-E209-185G-R38E-1W81-24GK";

function setup(props: Partial<React.ComponentProps<typeof RecoveryKitStep>> = {}) {
  const onDone = vi.fn();
  const onLost = vi.fn();
  render(<RecoveryKitStep recoveryKey={KEY} onDone={onDone} onLost={onLost} {...props} />);
  return { onDone, onLost };
}

const download = () => screen.getByRole("button", { name: /download recovery kit|save another copy/i });
const confirm = () => screen.getByRole("checkbox", { name: /saved my recovery kit/i });
const proceed = () => screen.getByRole("button", { name: /^continue$/i });

async function saveAndConfirm() {
  fireEvent.click(download());
  await screen.findByRole("status");
  fireEvent.click(confirm());
}

beforeEach(() => {
  resetFakeApi();
  fakeApi.recoveryKitSave.mockResolvedValue(true);
  fakeApi.recoveryKeyActivate.mockResolvedValue(undefined);
});

describe("RecoveryKitStep", () => {
  it("shows the key once, with a warning, and nothing is sent yet", () => {
    setup();
    expect(screen.getByText(KEY)).toBeInTheDocument();
    expect(screen.getByText(/only time it is shown/i)).toBeInTheDocument();
    expect(proceed()).toBeDisabled();
    expect(fakeApi.recoveryKitSave).not.toHaveBeenCalled();
    expect(fakeApi.recoveryKeyActivate).not.toHaveBeenCalled();
  });

  it("warns that a replaced kit stops working only when one is being replaced", () => {
    const { unmount } = render(<RecoveryKitStep recoveryKey={KEY} onDone={() => {}} onLost={() => {}} />);
    expect(screen.queryByText(/current recovery kit stops working/i)).not.toBeInTheDocument();
    unmount();

    render(<RecoveryKitStep recoveryKey={KEY} onDone={() => {}} onLost={() => {}} replacing />);
    expect(screen.getByText(/current recovery kit stops working/i)).toBeInTheDocument();
  });

  it("needs the kit saved and confirmed, both, before it can continue", async () => {
    setup();

    // Confirming without saving is not enough.
    fireEvent.click(confirm());
    expect(proceed()).toBeDisabled();
    fireEvent.click(confirm());

    // Saving without confirming is not enough either.
    fireEvent.click(download());
    await screen.findByRole("status");
    expect(proceed()).toBeDisabled();

    fireEvent.click(confirm());
    expect(proceed()).toBeEnabled();
    // Taking the confirmation back closes it again.
    fireEvent.click(confirm());
    expect(proceed()).toBeDisabled();
  });

  it("does not count a closed save dialog as saved", async () => {
    fakeApi.recoveryKitSave.mockResolvedValue(false);
    setup();

    fireEvent.click(download());
    await vi.waitFor(() => expect(fakeApi.recoveryKitSave).toHaveBeenCalledTimes(1));
    fireEvent.click(confirm());

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(proceed()).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains a file that could not be written and keeps the screen as it was", async () => {
    fakeApi.recoveryKitSave.mockRejectedValue("could not read or write that file");
    setup();

    fireEvent.click(download());

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn’t save the file there/i);
    expect(screen.getByText(KEY)).toBeInTheDocument();
    fireEvent.click(confirm());
    expect(proceed()).toBeDisabled();
  });

  it("activates the key, then goes on", async () => {
    const { onDone, onLost } = setup();
    await saveAndConfirm();

    fireEvent.click(proceed());

    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(fakeApi.recoveryKeyActivate).toHaveBeenCalledTimes(1);
    expect(onLost).not.toHaveBeenCalled();
  });

  it("sends the key only once even if Continue is pressed twice", async () => {
    let finish: () => void = () => {};
    fakeApi.recoveryKeyActivate.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const { onDone } = setup();
    await saveAndConfirm();

    fireEvent.click(proceed());
    fireEvent.click(screen.getByRole("button", { name: /saving…/i }));
    finish();

    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(fakeApi.recoveryKeyActivate).toHaveBeenCalledTimes(1);
  });

  it("stays put and can try again when the server cannot be reached", async () => {
    fakeApi.recoveryKeyActivate
      .mockRejectedValueOnce("could not reach the sync server")
      .mockResolvedValue(undefined);
    const { onDone, onLost } = setup();
    await saveAndConfirm();

    fireEvent.click(proceed());

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn’t reach the server/i);
    expect(screen.getByText(KEY)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(onLost).not.toHaveBeenCalled();

    fireEvent.click(proceed());
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(fakeApi.recoveryKeyActivate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["vault is locked", "locked", /locked while you were away/i, /unlock vault/i],
    ["invalid input", "expired", /waited too long/i, /^continue$/i],
  ] as const)(
    "drops the key when it was discarded (%s)",
    async (failure, reason, explanation, buttonName) => {
      fakeApi.recoveryKeyActivate.mockRejectedValue(failure);
      const { onDone, onLost } = setup();
      await saveAndConfirm();

      fireEvent.click(proceed());

      expect(await screen.findByRole("alert")).toHaveTextContent(explanation);
      // It cannot be used any more, so it is not left on screen.
      expect(screen.queryByText(KEY)).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(onLost).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: buttonName }));
      expect(onLost).toHaveBeenCalledWith(reason);
      expect(onDone).not.toHaveBeenCalled();
    },
  );

  it("offers Cancel only where backing out is allowed, and not mid-save", async () => {
    const { unmount } = render(<RecoveryKitStep recoveryKey={KEY} onDone={() => {}} onLost={() => {}} />);
    expect(screen.queryByRole("button", { name: /cancel/i })).not.toBeInTheDocument();
    unmount();

    const onCancel = vi.fn();
    let finish: (saved: boolean) => void = () => {};
    fakeApi.recoveryKitSave.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)));
    render(<RecoveryKitStep recoveryKey={KEY} onDone={() => {}} onLost={() => {}} onCancel={onCancel} />);

    fireEvent.click(download());
    expect(screen.getByRole("button", { name: /cancel/i })).toBeDisabled();
    finish(true);
    await screen.findByRole("status");

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("lets a second copy be saved", async () => {
    setup();
    fireEvent.click(download());
    await screen.findByRole("status");

    fireEvent.click(screen.getByRole("button", { name: /save another copy/i }));
    await vi.waitFor(() => expect(fakeApi.recoveryKitSave).toHaveBeenCalledTimes(2));
  });
});
