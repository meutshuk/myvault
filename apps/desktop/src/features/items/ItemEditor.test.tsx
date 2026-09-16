import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi, onVaultLocked: vi.fn().mockResolvedValue(() => {}) };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import { ItemEditor } from "./ItemEditor";

beforeEach(() => resetFakeApi());

describe("ItemEditor", () => {
  it("saves a login with the entered fields", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ItemEditor id={null} item={null} onSave={onSave} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: "GitHub" } });
    fireEvent.change(screen.getByLabelText(/^username$/i), { target: { value: "octocat" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "s3cret" } });
    fireEvent.change(screen.getByLabelText(/^urls$/i), {
      target: { value: "github.com\ngist.github.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /add item/i }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          type: "login",
          name: "GitHub",
          username: "octocat",
          password: "s3cret",
          urls: ["github.com", "gist.github.com"],
        }),
      ),
    );
  });

  it("saves a note with its content", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ItemEditor id={null} item={null} onSave={onSave} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText(/^kind$/i), { target: { value: "note" } });
    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: "Recovery" } });
    fireEvent.change(screen.getByLabelText(/^content$/i), { target: { value: "abc-123" } });
    fireEvent.click(screen.getByRole("button", { name: /add item/i }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ type: "note", name: "Recovery", content: "abc-123" }),
      ),
    );
  });

  it("requires a name", async () => {
    const onSave = vi.fn();
    render(<ItemEditor id={null} item={null} onSave={onSave} onCancel={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /add item/i }));
    expect(await screen.findByText(/give this item a name/i)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps the id when editing and hides the kind selector", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <ItemEditor
        id="item-7"
        item={{
          type: "login",
          name: "GitHub",
          username: "octocat",
          password: "s3cret",
          urls: [],
          notes: "",
        }}
        onSave={onSave}
        onCancel={() => {}}
      />,
    );

    expect(screen.queryByLabelText(/^kind$/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save item/i }));
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith("item-7", expect.anything()));
  });

  it("fills the password from the generator", async () => {
    fakeApi.generatePassword.mockResolvedValue("generated-password");
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /generate/i }));
    await vi.waitFor(() =>
      expect(screen.getByLabelText(/^password$/i)).toHaveValue("generated-password"),
    );
  });
});
