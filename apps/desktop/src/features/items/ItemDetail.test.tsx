import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi, onVaultLocked: vi.fn().mockResolvedValue(() => {}) };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import type { LoginItem } from "../../lib/ipc";
import { ItemDetail } from "./ItemDetail";

const login: LoginItem = {
  type: "login",
  name: "GitHub",
  username: "user@example.com",
  password: "s3cret",
  urls: ["github.com"],
  notes: "2FA enabled",
};

beforeEach(() => resetFakeApi());

function renderDetail(
  overrides: { onDeleted?: () => void; onEdit?: () => void; onConnect?: (id: string) => void } = {},
) {
  return render(
    <ItemDetail
      id="1"
      copyClearSecs={45}
      items={[]}
      onEdit={overrides.onEdit ?? (() => {})}
      onDeleted={overrides.onDeleted ?? (() => {})}
      onConnect={overrides.onConnect ?? (() => {})}
    />,
  );
}

describe("ItemDetail", () => {
  it("masks the password until revealed", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    renderDetail();

    expect(await screen.findByText("GitHub")).toBeInTheDocument();
    expect(screen.queryByText("s3cret")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /show/i }));
    expect(screen.getByText("s3cret")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /hide/i }));
    expect(screen.queryByText("s3cret")).not.toBeInTheDocument();
  });

  it("copies a field through the Rust core and reports the clear delay", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.itemCopyField.mockResolvedValue(undefined);
    renderDetail();

    await screen.findByText("GitHub");
    fireEvent.click(screen.getByRole("button", { name: /copy password/i }));

    await vi.waitFor(() => expect(fakeApi.itemCopyField).toHaveBeenCalledWith("1", "password"));
    expect(await screen.findByText(/clears in 45 seconds/i)).toBeInTheDocument();
  });

  it("requires confirmation before deleting", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    fakeApi.itemDelete.mockResolvedValue(undefined);
    const onDeleted = vi.fn();
    renderDetail({ onDeleted });

    await screen.findByText("GitHub");
    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    expect(fakeApi.itemDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    await vi.waitFor(() => expect(fakeApi.itemDelete).toHaveBeenCalledWith("1"));
    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });

  it("passes the loaded payload to the editor", async () => {
    fakeApi.itemGet.mockResolvedValue(login);
    const onEdit = vi.fn();
    renderDetail({ onEdit });

    await screen.findByText("GitHub");
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(onEdit).toHaveBeenCalledWith(login);
  });

  it("surfaces load errors", async () => {
    fakeApi.itemGet.mockRejectedValue("item not found");
    renderDetail();
    expect(await screen.findByText(/item not found/i)).toBeInTheDocument();
  });
});
