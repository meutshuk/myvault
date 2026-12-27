import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi };
});

import { ToastProvider } from "../../components/Toast";
import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { PasswordHistoryCard } from "./PasswordHistoryCard";

const NOVEMBER = Date.UTC(2026, 10, 3, 12) / 1000;
const MAY = Date.UTC(2026, 4, 20, 12) / 1000;

beforeEach(() => {
  resetFakeApi();
  fakeApi.oldPasswordDates.mockResolvedValue([NOVEMBER, MAY]);
  fakeApi.oldPasswordReveal.mockImplementation(async (_: string, date: number) =>
    date === NOVEMBER ? "newer-old" : "oldest",
  );
});

function setup() {
  const onChanged = vi.fn();
  render(<PasswordHistoryCard id="l1" copyClearSecs={45} refreshKey={0} onChanged={onChanged} />, {
    wrapper: ToastProvider,
  });
  return onChanged;
}

describe("PasswordHistoryCard", () => {
  it("takes no space for a login whose password never changed", async () => {
    fakeApi.oldPasswordDates.mockResolvedValue([]);
    setup();
    await vi.waitFor(() => expect(fakeApi.oldPasswordDates).toHaveBeenCalledWith("l1"));
    expect(screen.queryByRole("region", { name: "Password history" })).not.toBeInTheDocument();
  });

  it("lists dates only, and fetches a password when it is asked for, one at a time", async () => {
    setup();
    expect(await screen.findByText("Used until 3 Nov 2026")).toBeInTheDocument();
    expect(fakeApi.oldPasswordReveal).not.toHaveBeenCalled();
    const card = screen.getByRole("region", { name: "Password history" });

    fireEvent.click(screen.getByRole("button", { name: "Show the password used until 3 Nov 2026" }));
    await vi.waitFor(() => expect(card).toHaveTextContent("newer-old"));
    fireEvent.click(screen.getByRole("button", { name: "Show the password used until 20 May 2026" }));
    await vi.waitFor(() => expect(card).toHaveTextContent("oldest"));
    expect(card).not.toHaveTextContent("newer-old");
    fireEvent.click(screen.getByRole("button", { name: "Hide the password used until 20 May 2026" }));
    expect(card).not.toHaveTextContent("oldest");
  });

  it("copies one through Rust, without showing it", async () => {
    fakeApi.oldPasswordCopy.mockResolvedValue(undefined);
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Copy the password used until 20 May 2026" }));
    await vi.waitFor(() => expect(fakeApi.oldPasswordCopy).toHaveBeenCalledWith("l1", MAY));
    expect(await screen.findByText("Old password copied. It clears in 45 s.")).toBeInTheDocument();
    expect(fakeApi.oldPasswordReveal).not.toHaveBeenCalled();
  });

  it("clears the history only after asking", async () => {
    fakeApi.oldPasswordsClear.mockResolvedValue(undefined);
    const onChanged = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Clear" }));
    expect(fakeApi.oldPasswordsClear).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Clear history" }));
    await vi.waitFor(() => expect(fakeApi.oldPasswordsClear).toHaveBeenCalledWith("l1"));
    expect(await screen.findByText("Password history cleared.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Password history" })).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
