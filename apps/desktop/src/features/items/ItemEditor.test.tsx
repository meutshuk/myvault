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
    fireEvent.change(screen.getByLabelText(/^websites$/i), {
      target: { value: "github.com\ngist.github.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save login/i }));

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
    render(<ItemEditor id={null} item={null} initialType="note" onSave={onSave} onCancel={() => {}} />);

    expect(screen.getByRole("heading", { name: /new secure note/i })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: "Recovery" } });
    fireEvent.change(screen.getByLabelText(/^note$/i), { target: { value: "abc-123" } });
    fireEvent.click(screen.getByRole("button", { name: /save secure note/i }));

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

    fireEvent.click(screen.getByRole("button", { name: /save login/i }));
    expect(await screen.findByText(/give this item a name/i)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps the id when editing", async () => {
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

    expect(screen.getByRole("heading", { name: /edit login/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith("item-7", expect.anything()));
  });

  it("masks the password until shown", () => {
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);
    const input = screen.getByLabelText(/^password$/i);
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: /show/i }));
    expect(input).toHaveAttribute("type", "text");
  });

  it("fills the password from the generator and regenerates when options change", async () => {
    fakeApi.generatePassword.mockResolvedValue("generated-password");
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: /generate/i }));
    await vi.waitFor(() =>
      expect(screen.getByLabelText(/^password$/i)).toHaveValue("generated-password"),
    );
    expect(fakeApi.generatePassword).toHaveBeenLastCalledWith(
      expect.objectContaining({ length: 20, symbols: true }),
    );

    fireEvent.change(screen.getByLabelText(/^length$/i), { target: { value: "32" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /symbols/i }));
    await vi.waitFor(() =>
      expect(fakeApi.generatePassword).toHaveBeenLastCalledWith(
        expect.objectContaining({ length: 32, symbols: false }),
      ),
    );
  });

  it("keeps at least one character set switched on", async () => {
    fakeApi.generatePassword.mockResolvedValue("x");
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /generate/i }));

    for (const name of [/a–z/, /0–9/, /symbols/i]) {
      fireEvent.click(await screen.findByRole("checkbox", { name }));
    }
    expect(screen.getByRole("checkbox", { name: /A–Z/ })).toBeDisabled();
  });
});
