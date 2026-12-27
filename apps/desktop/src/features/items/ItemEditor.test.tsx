import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/ipc")>();
  const { fakeApi } = await import("../../test/fakeIpc");
  return { ...actual, api: fakeApi, onVaultLocked: vi.fn().mockResolvedValue(() => {}) };
});

import { fakeApi, resetFakeApi } from "../../test/fakeIpc";
import type { LoginItem } from "../../lib/ipc";
import { ItemEditor } from "./ItemEditor";

beforeEach(() => resetFakeApi());

describe("ItemEditor", () => {
  it("saves a login with the entered fields", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ItemEditor id={null} item={null} onSave={onSave} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "GitHub" } });
    fireEvent.change(screen.getByLabelText(/email or username/i), { target: { value: "octocat" } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: "s3cret" } });
    fireEvent.change(screen.getByLabelText("Website 1"), { target: { value: "github.com" } });
    fireEvent.click(screen.getByRole("button", { name: /add website/i }));
    fireEvent.change(screen.getByLabelText("Website 2"), { target: { value: "gist.github.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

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
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Recovery" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "abc-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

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

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith("item-7", expect.anything()));
  });

  it("lists every website of a login on its own line, and saves what is left without doubles", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const item: LoginItem = {
      type: "login",
      name: "Shop",
      username: "",
      password: "",
      urls: ["shop.example.com", "account.shop.example.com", "shop.example.net"],
      notes: "",
    };
    render(<ItemEditor id="l1" item={item} onSave={onSave} onCancel={() => {}} />);
    expect(screen.getByLabelText("Website 1")).toHaveValue("shop.example.com");
    expect(screen.getByLabelText("Website 3")).toHaveValue("shop.example.net");

    fireEvent.click(screen.getByRole("button", { name: "Remove website 2" }));
    expect(screen.getByLabelText("Website 2")).toHaveValue("shop.example.net");
    fireEvent.click(screen.getByRole("button", { name: "Add website" }));
    expect(screen.getByLabelText("Website 3")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Website 3"), { target: { value: " shop.example.com " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        "l1",
        expect.objectContaining({ urls: ["shop.example.com", "shop.example.net"] }),
      ),
    );
  });

  it("empties the only website line instead of taking it away", () => {
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);
    expect(screen.queryByRole("button", { name: "Remove website 1" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Website 1"), { target: { value: "example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove website 1" }));
    expect(screen.getByLabelText("Website 1")).toHaveValue("");
  });

  it("removes an empty website row", () => {
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /add website/i }));
    expect(screen.getByLabelText("Website 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove website 2" }));
    expect(screen.queryByLabelText("Website 2")).not.toBeInTheDocument();
  });

  it("asks for a new item to be saved before files can be added", () => {
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);
    const card = screen.getByRole("region", { name: "Attachments" });
    expect(card).toHaveTextContent("Save the item to add files.");
    expect(screen.queryByRole("button", { name: /add file/i })).not.toBeInTheDocument();
  });

  it("lists an existing item's files without letting the editor change them", async () => {
    fakeApi.attachmentList.mockResolvedValue([
      { id: "a1", file_name: "recovery-codes.txt", size: 300, mime: "text/plain", state: "synced" },
    ]);
    const item: LoginItem = { type: "login", name: "GitHub", username: "", password: "", urls: [], notes: "" };
    render(<ItemEditor id="item-1" item={item} onSave={vi.fn()} onCancel={() => {}} />);

    expect(await screen.findByText("recovery-codes.txt")).toBeInTheDocument();
    expect(fakeApi.attachmentList).toHaveBeenCalledWith("item-1");
    expect(screen.queryByRole("button", { name: /add file/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove recovery-codes/i })).not.toBeInTheDocument();
  });

  it("saves the 2FA secret that was pasted", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ItemEditor id={null} item={null} onSave={onSave} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "GitHub" } });
    fireEvent.change(screen.getByLabelText(/2fa secret key or otpauth/i), {
      target: { value: "  jbsw y3dp ehpk 3pxp " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // Tidying the secret is left to the Rust core; the field is only trimmed here.
    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(null, expect.objectContaining({ type: "login", totp: "jbsw y3dp ehpk 3pxp" })),
    );
  });

  it("saves a login without a 2FA secret as an empty one", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ItemEditor id={null} item={null} onSave={onSave} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "GitHub" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(null, expect.objectContaining({ totp: "" })),
    );
  });

  it("keeps the 2FA secret hidden until it is shown", () => {
    const item = {
      type: "login" as const,
      name: "GitHub",
      username: "octocat",
      password: "pw",
      urls: [],
      notes: "",
      totp: "JBSWY3DPEHPK3PXP",
    };
    render(<ItemEditor id="l1" item={item} onSave={vi.fn()} onCancel={() => {}} />);

    const field = screen.getByLabelText(/2fa secret key or otpauth/i);
    expect(field).toHaveValue("JBSWY3DPEHPK3PXP");
    expect(field).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Show 2FA secret" }));
    expect(field).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Hide 2FA secret" }));
    expect(field).toHaveAttribute("type", "password");
  });

  it("explains next to the field when the 2FA secret is not usable", async () => {
    const onSave = vi.fn().mockRejectedValue("invalid 2FA secret");
    render(<ItemEditor id={null} item={null} onSave={onSave} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "GitHub" } });
    fireEvent.change(screen.getByLabelText(/2fa secret key or otpauth/i), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/isn’t a usable 2fa secret/i);
    expect(screen.getByLabelText(/2fa secret key or otpauth/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/2fa secret key or otpauth/i)).toHaveAccessibleDescription(
      /isn’t a usable 2fa secret/i,
    );
    // Not also shown as a general error at the top.
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    // Typing again clears it.
    fireEvent.change(screen.getByLabelText(/2fa secret key or otpauth/i), { target: { value: "JBSWY3DPEHPK3PXP" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("still shows other save errors at the top", async () => {
    const onSave = vi.fn().mockRejectedValue("vault is locked");
    render(<ItemEditor id={null} item={null} onSave={onSave} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "GitHub" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/vault is locked/i);
    expect(screen.getByLabelText(/2fa secret key or otpauth/i)).toHaveAttribute("aria-invalid", "false");
  });

  it("files a new item in the chosen folder", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const folders = [
      { id: "f1", name: "Work" },
      { id: "f2", name: "Home" },
    ];
    render(<ItemEditor id={null} item={null} folders={folders} onSave={onSave} onCancel={() => {}} />);

    const picker = screen.getByLabelText("Folder");
    expect(picker).toHaveValue("");
    fireEvent.change(picker, { target: { value: "f2" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "GitHub" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(null, expect.objectContaining({ type: "login", folder_id: "f2" })),
    );
  });

  it("moves an item back out of its folder", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const item = {
      type: "note" as const,
      name: "Memo",
      content: "text",
      folder_id: "f1",
    };
    render(
      <ItemEditor
        id="n1"
        item={item}
        folders={[{ id: "f1", name: "Work" }]}
        onSave={onSave}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByLabelText("Folder")).toHaveValue("f1");
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith("n1", expect.objectContaining({ type: "note", folder_id: null })),
    );
  });

  it("shows a deleted folder as No folder", () => {
    const item = { type: "note" as const, name: "Memo", content: "text", folder_id: "gone" };
    render(
      <ItemEditor id="n1" item={item} folders={[{ id: "f1", name: "Work" }]} onSave={vi.fn()} onCancel={() => {}} />,
    );
    expect(screen.getByLabelText("Folder")).toHaveValue("");
  });

  it("keeps the favorite flag and folder of the item being edited", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const item = {
      type: "login" as const,
      name: "GitHub",
      username: "octocat",
      password: "s3cret",
      urls: [],
      notes: "",
      favorite: true,
      folder_id: "folder-1",
    };
    render(<ItemEditor id="1" item={item} onSave={onSave} onCancel={() => {}} />);

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "GitHub work" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        "1",
        expect.objectContaining({ name: "GitHub work", favorite: true, folder_id: "folder-1" }),
      ),
    );
  });

  it("masks the password until shown", () => {
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);
    const input = screen.getByLabelText(/^password$/i);
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input).toHaveAttribute("type", "text");
  });

  it("fills the password from the generator and regenerates when options change", async () => {
    fakeApi.generatePassword.mockResolvedValue("generated-password");
    render(<ItemEditor id={null} item={null} onSave={vi.fn()} onCancel={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "Generate password" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Generate password" }));

    for (const name of [/a–z/, /0–9/, /symbols/i]) {
      fireEvent.click(await screen.findByRole("checkbox", { name }));
    }
    expect(screen.getByRole("checkbox", { name: /A–Z/ })).toBeDisabled();
  });
});
