import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { RecoveryKitCard } from "./RecoveryKitCard";

const KEY = "MV1-000G-40R4-0M30-E209-185G-R38E-1W81-24GK";
const made = { configured: true, created_at: "2026-12-16T12:00:00Z" };
const none = { configured: false, created_at: null };

const typePassword = (value: string) =>
  fireEvent.change(screen.getByLabelText(/^master password$/i), { target: { value } });

beforeEach(() => {
  resetFakeApi();
  fakeApi.recoveryKitSave.mockResolvedValue(true);
  fakeApi.recoveryKeyActivate.mockResolvedValue(undefined);
  fakeApi.recoveryKeyDiscard.mockResolvedValue(undefined);
});

describe("RecoveryKitCard", () => {
  it("says when the kit was made and offers to replace it", async () => {
    fakeApi.recoveryStatus.mockResolvedValue(made);
    render(<RecoveryKitCard />);

    expect(await screen.findByText(/recovery kit created/i)).toBeInTheDocument();
    expect(screen.getByText(/december.*2026/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /replace recovery kit/i })).toBeInTheDocument();
    expect(screen.queryByText(/no recovery kit/i)).not.toBeInTheDocument();
  });

  it("warns when there is no kit, and makes creating one the main action", async () => {
    fakeApi.recoveryStatus.mockResolvedValue(none);
    render(<RecoveryKitCard />);

    expect(await screen.findByText(/no recovery kit/i)).toBeInTheDocument();
    expect(screen.getByText(/can’t be recovered/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create recovery kit/i })).toHaveClass("btn-primary");
  });

  it("can try again when the server cannot be reached", async () => {
    fakeApi.recoveryStatus.mockRejectedValueOnce("could not reach the sync server").mockResolvedValue(made);
    render(<RecoveryKitCard />);

    expect(await screen.findByText(/couldn’t check your recovery kit/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByText(/recovery kit created/i)).toBeInTheDocument();
    expect(fakeApi.recoveryStatus).toHaveBeenCalledTimes(2);
  });

  it("explains that a kit needs an account, without a pointless retry", async () => {
    fakeApi.recoveryStatus.mockRejectedValue("invalid input");
    render(<RecoveryKitCard />);

    expect(await screen.findByText(/belongs to a myvault account/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /try again/i })).not.toBeInTheDocument();
  });

  it("asks for the master password before it shows any key", async () => {
    fakeApi.recoveryStatus.mockResolvedValue(none);
    render(<RecoveryKitCard />);

    fireEvent.click(await screen.findByRole("button", { name: /create recovery kit/i }));

    expect(screen.getByLabelText(/^master password$/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^continue$/i })).toBeDisabled();
    expect(fakeApi.recoveryKeyCreate).not.toHaveBeenCalled();
    expect(screen.queryByText(KEY)).not.toBeInTheDocument();
  });

  it("refuses a wrong password in plain words and shows no key", async () => {
    fakeApi.recoveryStatus.mockResolvedValue(none);
    fakeApi.recoveryKeyCreate.mockRejectedValue("invalid master password");
    render(<RecoveryKitCard />);
    fireEvent.click(await screen.findByRole("button", { name: /create recovery kit/i }));

    typePassword("not it");
    fireEvent.click(screen.getByRole("button", { name: /^continue$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That isn’t your current master password.");
    expect(screen.queryByText(KEY)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^master password$/i)).toBeInTheDocument();
  });

  it("goes from password to saved kit, and then shows it as made", async () => {
    fakeApi.recoveryStatus.mockResolvedValueOnce(none).mockResolvedValue(made);
    fakeApi.recoveryKeyCreate.mockResolvedValue(KEY);
    render(<RecoveryKitCard />);
    fireEvent.click(await screen.findByRole("button", { name: /create recovery kit/i }));

    typePassword("correct horse battery staple");
    fireEvent.click(screen.getByRole("button", { name: /^continue$/i }));

    expect(await screen.findByText(KEY)).toBeInTheDocument();
    expect(fakeApi.recoveryKeyCreate).toHaveBeenCalledWith("correct horse battery staple");
    // The password is not kept around once it has been used.
    expect(screen.queryByLabelText(/^master password$/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /download recovery kit/i }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /saved my recovery kit/i }));
    fireEvent.click(screen.getByRole("button", { name: /^finish$/i }));

    expect(await screen.findByText(/recovery kit created/i)).toBeInTheDocument();
    expect(fakeApi.recoveryKeyActivate).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(KEY)).not.toBeInTheDocument();
  });

  it("warns that replacing a kit retires the old one", async () => {
    fakeApi.recoveryStatus.mockResolvedValue(made);
    fakeApi.recoveryKeyCreate.mockResolvedValue(KEY);
    render(<RecoveryKitCard />);

    fireEvent.click(await screen.findByRole("button", { name: /replace recovery kit/i }));
    expect(screen.getByText(/stops working once you finish/i)).toBeInTheDocument();

    typePassword("correct horse battery staple");
    fireEvent.click(screen.getByRole("button", { name: /^continue$/i }));
    await screen.findByText(KEY);
    expect(screen.getByText(/current recovery kit stops working/i)).toBeInTheDocument();
  });

  it("backing out of the password prompt changes nothing", async () => {
    fakeApi.recoveryStatus.mockResolvedValue(made);
    render(<RecoveryKitCard />);
    fireEvent.click(await screen.findByRole("button", { name: /replace recovery kit/i }));

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    expect(screen.getByRole("button", { name: /replace recovery kit/i })).toBeInTheDocument();
    expect(fakeApi.recoveryKeyCreate).not.toHaveBeenCalled();
    expect(fakeApi.recoveryKeyDiscard).not.toHaveBeenCalled();
  });

  it("cancelling with a key on screen throws it away and drops it from the page", async () => {
    fakeApi.recoveryStatus.mockResolvedValue(none);
    fakeApi.recoveryKeyCreate.mockResolvedValue(KEY);
    render(<RecoveryKitCard />);
    fireEvent.click(await screen.findByRole("button", { name: /create recovery kit/i }));
    typePassword("correct horse battery staple");
    fireEvent.click(screen.getByRole("button", { name: /^continue$/i }));
    await screen.findByText(KEY);

    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    expect(screen.queryByText(KEY)).not.toBeInTheDocument();
    expect(fakeApi.recoveryKeyDiscard).toHaveBeenCalledTimes(1);
    expect(fakeApi.recoveryKeyActivate).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /create recovery kit/i })).toBeInTheDocument();
  });

  it("is a labelled section of its own", async () => {
    fakeApi.recoveryStatus.mockResolvedValue(none);
    render(<RecoveryKitCard />);
    const section = await screen.findByRole("region", { name: /recovery kit/i });
    expect(within(section).getByRole("heading", { name: /recovery kit/i })).toBeInTheDocument();
  });
});
