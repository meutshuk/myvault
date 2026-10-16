import { beforeEach, describe, expect, it, vi } from "vitest";
import { promptSaveOrUpdate } from "../src/content/autosave";

describe("Extension Autosave", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    // Mock chrome.runtime.sendMessage
    globalThis.chrome = {
      runtime: {
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
      },
    } as unknown as typeof chrome;
  });

  it("renders a save toast prompt and allows dismissing", () => {
    promptSaveOrUpdate("save", "alice@example.com", "mysecretpass");

    const toast = document.querySelector(".myvault-toast");
    expect(toast).toBeInTheDocument();
    expect(toast).toHaveTextContent(/save password to myvault\?/i);
    expect(toast).toHaveTextContent(/alice@example.com/i);

    const dismissBtn = toast?.querySelector<HTMLButtonElement>(".myvault-dismiss-btn");
    dismissBtn?.click();

    expect(document.querySelector(".myvault-toast")).not.toBeInTheDocument();
  });

  it("renders an update toast prompt and triggers UPDATE_LOGIN on click", async () => {
    promptSaveOrUpdate("update", "bob", "newpass123", "item-99");

    const toast = document.querySelector(".myvault-toast");
    expect(toast).toHaveTextContent(/update password in myvault\?/i);

    const saveBtn = toast?.querySelector<HTMLButtonElement>(".myvault-save-btn");
    expect(saveBtn).toHaveTextContent("Update");

    saveBtn?.click();

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "UPDATE_LOGIN",
      id: "item-99",
      password: "newpass123",
    });
  });
});
