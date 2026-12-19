import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { BiometricUnlock } from "./BiometricUnlock";

const usable = { supported: true, enabled: true, usable: true, denied: null };

beforeEach(() => resetFakeApi());

describe("BiometricUnlock", () => {
  it("shows nothing when it is not turned on", async () => {
    const { container } = render(<BiometricUnlock onUnlocked={() => {}} />);
    await waitFor(() => expect(fakeApi.deviceUnlockStatus).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(fakeApi.deviceUnlockUnlock).not.toHaveBeenCalled();
  });

  it("asks once by itself, and opens the app when it passes", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue(usable);
    fakeApi.deviceUnlockUnlock.mockResolvedValue("unlocked");
    const onUnlocked = vi.fn();
    render(<BiometricUnlock onUnlocked={onUnlocked} />);

    await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
    expect(fakeApi.deviceUnlockUnlock).toHaveBeenCalledTimes(1);
  });

  it("stays quiet after the prompt is cancelled, and the button asks again", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue(usable);
    fakeApi.deviceUnlockUnlock.mockResolvedValueOnce("cancelled").mockResolvedValueOnce("unlocked");
    const onUnlocked = vi.fn();
    render(<BiometricUnlock onUnlocked={onUnlocked} />);

    const button = await screen.findByRole("button", { name: /fingerprint or face/i });
    await waitFor(() => expect(fakeApi.deviceUnlockUnlock).toHaveBeenCalledTimes(1));
    expect(onUnlocked).not.toHaveBeenCalled();

    fireEvent.click(button);
    await waitFor(() => expect(onUnlocked).toHaveBeenCalled());
    expect(fakeApi.deviceUnlockUnlock).toHaveBeenCalledTimes(2);
  });

  it("says when a finger was not recognised and lets them retry", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue(usable);
    fakeApi.deviceUnlockUnlock.mockResolvedValue("failed");
    render(<BiometricUnlock onUnlocked={() => {}} />);
    expect(await screen.findByText(/wasn’t recognised/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /fingerprint or face/i })).toBeEnabled();
  });

  it("drops the button when too many tries turn it off", async () => {
    fakeApi.deviceUnlockStatus
      .mockResolvedValueOnce(usable)
      .mockResolvedValue({ supported: true, enabled: false, usable: false, denied: null });
    fakeApi.deviceUnlockUnlock.mockResolvedValue("password_required");
    render(<BiometricUnlock onUnlocked={() => {}} />);

    expect(await screen.findByText(/biometric unlock is off/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: /fingerprint or face/i })).not.toBeInTheDocument());
  });

  it("explains a changed fingerprint", async () => {
    fakeApi.deviceUnlockStatus
      .mockResolvedValueOnce(usable)
      .mockResolvedValue({ supported: true, enabled: false, usable: false, denied: null });
    fakeApi.deviceUnlockUnlock.mockResolvedValue("invalidated");
    render(<BiometricUnlock onUnlocked={() => {}} />);
    expect(await screen.findByText(/fingerprints or face changed/i)).toBeInTheDocument();
  });

  it("explains why it is waiting for the master password, without a button or a prompt", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue({ supported: true, enabled: true, usable: false, denied: "restarted" });
    render(<BiometricUnlock onUnlocked={() => {}} />);
    expect(await screen.findByText(/phone restarted/i)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(fakeApi.deviceUnlockUnlock).not.toHaveBeenCalled();
  });

  it("falls back to the password when the call fails", async () => {
    fakeApi.deviceUnlockStatus.mockResolvedValue(usable);
    fakeApi.deviceUnlockUnlock.mockRejectedValue("internal error");
    render(<BiometricUnlock onUnlocked={() => {}} />);
    expect(await screen.findByText(/couldn’t use biometrics/i)).toBeInTheDocument();
  });
});
