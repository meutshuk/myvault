import { fireEvent, render, screen } from "@testing-library/react";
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
  },
  created: true,
  verification_required: false,
};

beforeEach(() => resetFakeApi());

describe("WelcomeScreen", () => {
  it("defaults to sign in with email and master password", () => {
    render(<WelcomeScreen onUnlocked={() => {}} />);
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^master password$/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/confirm master password/i)).not.toBeInTheDocument();
  });

  it("reveals the code, confirmation, and hint when creating an account", () => {
    render(<WelcomeScreen onUnlocked={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    expect(screen.getByLabelText(/verification code/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/confirm master password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password hint/i)).toBeInTheDocument();
  });

  it("signs in with email and master password", async () => {
    fakeApi.accountConnect.mockResolvedValue({ ...connected, created: false });
    const onUnlocked = vi.fn();
    render(<WelcomeScreen onUnlocked={onUnlocked} />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "user@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountConnect).toHaveBeenCalledWith(
        "user@example.com",
        "correct horse battery staple",
        undefined,
        undefined,
      ),
    );
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalled());
  });

  it("creates an account with a code and hint", async () => {
    fakeApi.accountRequestVerification.mockResolvedValue(undefined);
    fakeApi.accountConnect.mockResolvedValue(connected);
    const onUnlocked = vi.fn();
    render(<WelcomeScreen onUnlocked={onUnlocked} />);

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "new@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /email me a code/i }));
    await vi.waitFor(() =>
      expect(fakeApi.accountRequestVerification).toHaveBeenCalledWith("new@example.com"),
    );

    fireEvent.change(screen.getByLabelText(/verification code/i), {
      target: { value: "123456" },
    });
    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.change(screen.getByLabelText(/confirm master password/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.change(screen.getByLabelText(/password hint/i), {
      target: { value: "first pet" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    await vi.waitFor(() =>
      expect(fakeApi.accountConnect).toHaveBeenCalledWith(
        "new@example.com",
        "correct horse battery staple",
        "123456",
        "first pet",
      ),
    );
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalled());
  });

  it("guides the user to enter a code when the server requires verification", async () => {
    fakeApi.accountConnect.mockResolvedValue({
      status: { configured: false, server_url: null, email: null, device_id: null },
      created: false,
      verification_required: true,
    });
    const onUnlocked = vi.fn();
    render(<WelcomeScreen onUnlocked={onUnlocked} />);

    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "new@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.change(screen.getByLabelText(/confirm master password/i), {
      target: { value: "correct horse battery staple" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(await screen.findByText(/check your email for a verification code/i)).toBeInTheDocument();
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it("shows the error and stays locked when credentials are wrong", async () => {
    fakeApi.accountConnect.mockRejectedValue("invalid email or master password");
    const onUnlocked = vi.fn();
    render(<WelcomeScreen onUnlocked={onUnlocked} />);

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "user@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^master password$/i), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(await screen.findByText(/invalid email or master password/i)).toBeInTheDocument();
    expect(onUnlocked).not.toHaveBeenCalled();
  });
});
