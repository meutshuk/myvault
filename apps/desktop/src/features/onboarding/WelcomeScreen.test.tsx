import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi, onVaultLocked: vi.fn().mockResolvedValue(() => {}) };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { WelcomeScreen } from "./WelcomeScreen";

const connected = {
  status: {
    configured: true,
    server_url: "https://vault.example.com",
    email: "user@example.com",
    device_id: "device-1",
    pending_changes: 0,
    pending_uploads: 0,
  },
  created: true,
  verification_required: false,
};

beforeEach(() => resetFakeApi());

describe("WelcomeScreen", () => {
  it("defaults to sign-in with email input", () => {
    render(<WelcomeScreen onUnlocked={() => {}} />);
    expect(screen.getByRole("heading", { name: /sign in/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^master password$/i)).not.toBeInTheDocument();
  });

  it("switches modes with a toggle and shows setup progress", () => {
    render(<WelcomeScreen onUnlocked={() => {}} />);
    const signIn = screen.getByRole("button", { name: /^sign in$/i });
    const create = screen.getByRole("button", { name: /^create account$/i });
    expect(signIn).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("list", { name: /account setup/i })).not.toBeInTheDocument();

    fireEvent.click(create);
    expect(create).toHaveAttribute("aria-pressed", "true");
    const steps = screen.getByRole("list", { name: /account setup/i });
    expect(steps).toHaveTextContent(/email.*code.*master password.*recovery kit/i);
    expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent(/^email$/i);
  });

  it("sign-in progresses to password screen on prelogin and unlocks", async () => {
    fakeApi.accountPrelogin.mockResolvedValue({ exists: true });
    fakeApi.accountConnect.mockResolvedValue({ ...connected, created: false });
    const onUnlocked = vi.fn();
    render(<WelcomeScreen onUnlocked={onUnlocked} />);

    // Step 1: Email
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountPrelogin).toHaveBeenCalledWith("user@example.com"),
    );

    // Step 2: "Welcome back" & Master Password
    expect(await screen.findByRole("heading", { name: /welcome back/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/^master password$/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: /unlock vault/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountConnect).toHaveBeenCalledWith(
        "user@example.com",
        "correct horse battery staple",
      ),
    );
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalled());
  });

  it("sign-in alerts when account does not exist and offers account creation", async () => {
    fakeApi.accountPrelogin.mockResolvedValue({ exists: false });
    render(<WelcomeScreen onUnlocked={() => {}} />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "unknown@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountPrelogin).toHaveBeenCalledWith("unknown@example.com"),
    );
    expect(await screen.findByText(/no account found/i)).toBeInTheDocument();
  });

  it("sign-in allows requesting password hint", async () => {
    fakeApi.accountPrelogin.mockResolvedValue({ exists: true });
    fakeApi.accountRequestHint.mockResolvedValue(undefined);
    render(<WelcomeScreen onUnlocked={() => {}} />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "hintuser@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(await screen.findByRole("heading", { name: /welcome back/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /send my password hint/i }));
    await vi.waitFor(() =>
      expect(fakeApi.accountRequestHint).toHaveBeenCalledWith("hintuser@example.com"),
    );
    expect(await screen.findByText(/if an account hint exists/i)).toBeInTheDocument();
  });

  it("sign-up progresses through Email -> OTP auto-submit -> Master Password setup", async () => {
    fakeApi.accountRequestVerification.mockResolvedValue(undefined);
    fakeApi.accountVerifyOtp.mockResolvedValue(undefined);
    fakeApi.accountConnect.mockResolvedValue(connected);
    const onUnlocked = vi.fn();
    render(<WelcomeScreen onUnlocked={onUnlocked} />);

    // Switch to Create account
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    expect(screen.getByRole("heading", { name: /enter your email/i })).toBeInTheDocument();

    // Step 1: Submit email
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "newuser@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountRequestVerification).toHaveBeenCalledWith("newuser@example.com"),
    );

    // Step 2: OTP screen with auto-submit
    expect(await screen.findByRole("heading", { name: /check your email/i })).toBeInTheDocument();
    const codeInput = screen.getByLabelText(/verification code/i);

    // Entering 6 digits triggers verification
    fireEvent.change(codeInput, { target: { value: "849201" } });

    await vi.waitFor(() =>
      expect(fakeApi.accountVerifyOtp).toHaveBeenCalledWith("newuser@example.com", "849201"),
    );

    // Step 3: Set Master Password
    expect(await screen.findByRole("heading", { name: /set master password/i })).toBeInTheDocument();
    expect(screen.getByText(/zero-knowledge security/i)).toBeInTheDocument();
    expect(screen.getByText(/email verified: newuser@example\.com/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.change(screen.getByLabelText(/^confirm master password$/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.change(screen.getByLabelText(/password hint/i), {
      target: { value: "my favourite pet" },
    });

    fireEvent.click(screen.getByRole("button", { name: /create encrypted vault/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountConnect).toHaveBeenCalledWith(
        "newuser@example.com",
        "correct horse battery staple",
        "849201",
        "my favourite pet",
      ),
    );
    // The vault does not open yet: the recovery kit comes first.
    expect(await screen.findByRole("heading", { name: /save your recovery kit/i })).toBeInTheDocument();
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it("sign-up stays on OTP screen and displays error when OTP is invalid", async () => {
    fakeApi.accountRequestVerification.mockResolvedValue(undefined);
    fakeApi.accountVerifyOtp.mockRejectedValue("invalid or expired verification code");
    render(<WelcomeScreen onUnlocked={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "test@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(await screen.findByRole("heading", { name: /check your email/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/verification code/i), {
      target: { value: "000000" },
    });

    expect(await screen.findByText(/invalid or expired verification code/i)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /set master password/i })).not.toBeInTheDocument();
  });

  it("sign-up allows resending verification code", async () => {
    fakeApi.accountRequestVerification.mockResolvedValue(undefined);
    render(<WelcomeScreen onUnlocked={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "resend@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(await screen.findByRole("heading", { name: /check your email/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /resend code/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountRequestVerification).toHaveBeenCalledTimes(2),
    );
    expect(await screen.findByText(/a fresh verification code was sent/i)).toBeInTheDocument();
  });

  it("counts down to the code's expiry, and a resend starts the count again", async () => {
    // Only the clock and its interval are faked, so the awaits in the flow still run.
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    try {
      fakeApi.accountRequestVerification.mockResolvedValue(undefined);
      render(<WelcomeScreen onUnlocked={() => {}} />);

      fireEvent.click(screen.getByRole("button", { name: /create account/i }));
      fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "timer@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: /continue/i }));
      expect(await screen.findByText("Code expires in 10:00")).toBeInTheDocument();

      act(() => void vi.advanceTimersByTime(4 * 60_000));
      expect(screen.getByText("Code expires in 6:00")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /resend code/i }));
      expect(await screen.findByText(/a fresh verification code was sent/i)).toBeInTheDocument();
      expect(screen.getByText("Code expires in 10:00")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps counting down from the first code when a resend fails", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    try {
      fakeApi.accountRequestVerification.mockResolvedValueOnce(undefined);
      fakeApi.accountRequestVerification.mockRejectedValueOnce("could not reach the server");
      render(<WelcomeScreen onUnlocked={() => {}} />);

      fireEvent.click(screen.getByRole("button", { name: /create account/i }));
      fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "timer@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: /continue/i }));
      await screen.findByText("Code expires in 10:00");

      act(() => void vi.advanceTimersByTime(4 * 60_000));
      fireEvent.click(screen.getByRole("button", { name: /resend code/i }));
      expect(await screen.findByText(/could not reach the server/i)).toBeInTheDocument();
      expect(screen.getByText("Code expires in 6:00")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sign-up validates password length and confirmation match", async () => {
    fakeApi.accountRequestVerification.mockResolvedValue(undefined);
    fakeApi.accountVerifyOtp.mockResolvedValue(undefined);
    render(<WelcomeScreen onUnlocked={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "valid@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    const codeInput = await screen.findByLabelText(/verification code/i);
    fireEvent.change(codeInput, { target: { value: "111111" } });

    expect(await screen.findByRole("heading", { name: /set master password/i })).toBeInTheDocument();

    // Password too short
    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "short" },
    });
    expect(screen.getByText(/use at least 8 characters/i)).toBeInTheDocument();

    // Passwords mismatch
    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "longenoughpassword" },
    });
    fireEvent.change(screen.getByLabelText(/^confirm master password$/i), {
      target: { value: "differentpassword" },
    });
    expect(screen.getByText(/those passwords don't match yet/i)).toBeInTheDocument();

    const submitBtn = screen.getByRole("button", { name: /create encrypted vault/i });
    expect(submitBtn).toBeDisabled();
  });

  it("pre-fills remembered email from localStorage", () => {
    localStorage.setItem("myvault:last_email", "remembered@example.com");
    render(<WelcomeScreen onUnlocked={() => {}} />);

    const emailInput = screen.getByLabelText(/email/i) as HTMLInputElement;
    expect(emailInput.value).toBe("remembered@example.com");
    localStorage.removeItem("myvault:last_email");
  });

  it("ticks off the master password checklist as it is met", async () => {
    fakeApi.accountRequestVerification.mockResolvedValue(undefined);
    fakeApi.accountVerifyOtp.mockResolvedValue(undefined);
    render(<WelcomeScreen onUnlocked={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "valid@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    fireEvent.change(await screen.findByLabelText(/verification code/i), { target: { value: "111111" } });
    await screen.findByRole("heading", { name: /set master password/i });

    expect(screen.getByText("Passwords match")).toHaveTextContent(/not yet/);
    fireEvent.change(screen.getByLabelText(/^master password$/i), { target: { value: "Arctic!Slate#2026" } });
    fireEvent.change(screen.getByLabelText(/^confirm master password$/i), { target: { value: "Arctic!Slate#2026" } });
    for (const label of ["12+ characters", "Upper & lowercase", "Number & symbol", "Passwords match"]) {
      expect(screen.getByText(label)).toHaveTextContent(/done/);
    }
    expect(screen.getByText(/bits • strong/i)).toBeInTheDocument();
  });

  it("offers the master password and nothing marked as coming soon on the password step", async () => {
    fakeApi.accountPrelogin.mockResolvedValue({ exists: true });
    render(<WelcomeScreen onUnlocked={() => {}} />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    await screen.findByRole("heading", { name: /welcome back/i });
    expect(screen.queryByRole("button", { name: /passkey|touch id|coming soon/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/^soon$/i)).not.toBeInTheDocument();
  });

  it("offers the recovery flow from the password step, with the email carried over", async () => {
    fakeApi.accountPrelogin.mockResolvedValue({ exists: true });
    render(<WelcomeScreen onUnlocked={() => {}} />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    await screen.findByRole("heading", { name: /welcome back/i });

    // Two different ways out of a forgotten password: the hint, and the last resort.
    expect(screen.getByRole("button", { name: /send my password hint/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /forgot master password/i }));

    expect(screen.getByRole("heading", { name: /reset your master password/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /i have my recovery kit/i }));
    expect(screen.getByLabelText(/account email/i)).toHaveValue("user@example.com");
  });

  it("returns to the password step when the reset is abandoned", async () => {
    fakeApi.accountPrelogin.mockResolvedValue({ exists: true });
    fakeApi.recoveryCancel.mockResolvedValue(undefined);
    render(<WelcomeScreen onUnlocked={() => {}} />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "user@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    await screen.findByRole("heading", { name: /welcome back/i });

    fireEvent.click(screen.getByRole("button", { name: /forgot master password/i }));
    fireEvent.click(screen.getByRole("button", { name: /back to sign in/i }));
    expect(await screen.findByRole("heading", { name: /welcome back/i })).toBeInTheDocument();
  });
});

describe("WelcomeScreen recovery kit step", () => {
  const KEY = "MV1-000G-40R4-0M30-E209-185G-R38E-1W81-24GK";
  const PASSWORD = "correct horse battery staple";

  /** Walks sign-up as far as the master password form, filled in and ready to submit. */
  async function reachPasswordStep() {
    fakeApi.accountRequestVerification.mockResolvedValue(undefined);
    fakeApi.accountVerifyOtp.mockResolvedValue(undefined);
    fakeApi.accountConnect.mockResolvedValue(connected);
    fakeApi.recoveryKeyCreate.mockResolvedValue(KEY);
    const onUnlocked = vi.fn();
    const onLocked = vi.fn();
    render(<WelcomeScreen onUnlocked={onUnlocked} onLocked={onLocked} />);

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "newuser@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    fireEvent.change(await screen.findByLabelText(/verification code/i), { target: { value: "849201" } });
    await screen.findByRole("heading", { name: /set master password/i });
    fireEvent.change(screen.getByLabelText(/^master password$/i), { target: { value: PASSWORD } });
    fireEvent.change(screen.getByLabelText(/^confirm master password$/i), { target: { value: PASSWORD } });
    return { onUnlocked, onLocked };
  }

  const createVault = () => fireEvent.click(screen.getByRole("button", { name: /create encrypted vault/i }));

  async function reachKitStep() {
    const handlers = await reachPasswordStep();
    createVault();
    await screen.findByRole("heading", { name: /save your recovery kit/i });
    return handlers;
  }

  it("shows the new key after the account is made, with the password already forgotten", async () => {
    const { onUnlocked } = await reachPasswordStep();
    createVault();

    expect(await screen.findByRole("heading", { name: /save your recovery kit/i })).toBeInTheDocument();
    expect(screen.getByText(KEY)).toBeInTheDocument();
    expect(fakeApi.recoveryKeyCreate).toHaveBeenCalledWith(PASSWORD);
    expect(onUnlocked).not.toHaveBeenCalled();

    // The master password is no longer held by the screen.
    expect(screen.queryByLabelText(/master password/i)).not.toBeInTheDocument();
    // Four steps, on the last one.
    const steps = screen.getByRole("list", { name: /account setup/i });
    expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent(/recovery kit/i);
    expect(screen.getByText(/step 4 of 4/i)).toBeInTheDocument();
  });

  it("cannot be switched away from, because the key would be lost", async () => {
    await reachKitStep();
    expect(screen.queryByRole("button", { name: /^sign in$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^create account$/i })).not.toBeInTheDocument();
  });

  it("opens the vault only after the kit was saved, confirmed and activated", async () => {
    fakeApi.recoveryKitSave.mockResolvedValue(true);
    fakeApi.recoveryKeyActivate.mockResolvedValue(undefined);
    const { onUnlocked } = await reachKitStep();

    const open = screen.getByRole("button", { name: /open my vault/i });
    expect(open).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: /saved my recovery kit/i }));
    expect(open).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /download recovery kit/i }));
    await vi.waitFor(() => expect(open).toBeEnabled());
    expect(fakeApi.recoveryKeyActivate).not.toHaveBeenCalled();
    expect(onUnlocked).not.toHaveBeenCalled();

    fireEvent.click(open);
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
    expect(fakeApi.recoveryKeyActivate).toHaveBeenCalledTimes(1);
  });

  it("retries making the key without registering the account a second time", async () => {
    const { onUnlocked } = await reachPasswordStep();
    fakeApi.recoveryKeyCreate.mockRejectedValueOnce("internal error").mockResolvedValue(KEY);

    createVault();
    expect(await screen.findByRole("alert")).toHaveTextContent("internal error");
    expect(fakeApi.accountConnect).toHaveBeenCalledTimes(1);

    createVault();
    expect(await screen.findByRole("heading", { name: /save your recovery kit/i })).toBeInTheDocument();
    expect(fakeApi.accountConnect).toHaveBeenCalledTimes(1);
    expect(fakeApi.recoveryKeyCreate).toHaveBeenCalledTimes(2);
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it("sends the person to unlock when the vault locked before the key was activated", async () => {
    fakeApi.recoveryKitSave.mockResolvedValue(true);
    fakeApi.recoveryKeyActivate.mockRejectedValue("vault is locked");
    const { onUnlocked, onLocked } = await reachKitStep();

    fireEvent.click(screen.getByRole("button", { name: /download recovery kit/i }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /saved my recovery kit/i }));
    fireEvent.click(screen.getByRole("button", { name: /open my vault/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/locked while you were away/i);
    // The discarded key is not left on screen.
    expect(screen.queryByText(KEY)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /unlock vault/i }));
    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it("goes on to the vault when the key expired, since Settings can make another", async () => {
    fakeApi.recoveryKitSave.mockResolvedValue(true);
    fakeApi.recoveryKeyActivate.mockRejectedValue("invalid input");
    const { onUnlocked, onLocked } = await reachKitStep();

    fireEvent.click(screen.getByRole("button", { name: /download recovery kit/i }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /saved my recovery kit/i }));
    fireEvent.click(screen.getByRole("button", { name: /open my vault/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/waited too long/i);
    expect(screen.queryByText(KEY)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^continue$/i }));
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    expect(onLocked).not.toHaveBeenCalled();
  });

  it("no longer says that nobody can recover the vault", async () => {
    await reachPasswordStep();
    expect(screen.queryByText(/nobody can recover your data/i)).not.toBeInTheDocument();
    expect(screen.getByText(/recovery kit: the only way back in/i)).toBeInTheDocument();
  });
});
