import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkAndPromptPendingLogin,
  handleFormSubmission,
  promptSaveOrUpdate,
} from "../src/content/autosave";
import { normalizeLoginUrl } from "../src/lib/domain";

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

  it("renders a save toast prompt and dismissing dispatches CLEAR_PENDING_LOGIN", () => {
    promptSaveOrUpdate("save", "alice@example.com", "mysecretpass");

    const toast = document.querySelector(".myvault-toast");
    expect(toast).toBeInTheDocument();
    expect(toast).toHaveTextContent(/save password to myvault\?/i);
    expect(toast).toHaveTextContent(/alice@example.com/i);

    const dismissBtn = toast?.querySelector<HTMLButtonElement>(".myvault-dismiss-btn");
    dismissBtn?.click();

    expect(document.querySelector(".myvault-toast")).not.toBeInTheDocument();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "CLEAR_PENDING_LOGIN",
    });
  });

  it("renders an update toast prompt and triggers UPDATE_LOGIN and CLEAR_PENDING_LOGIN on click", async () => {
    promptSaveOrUpdate("update", "bob", "newpass123", "item-99");

    const toast = document.querySelector(".myvault-toast");
    expect(toast).toHaveTextContent(/update password in myvault\?/i);

    const saveBtn = toast?.querySelector<HTMLButtonElement>(".myvault-save-btn");
    expect(saveBtn).toHaveTextContent("Update");

    saveBtn?.click();
    await new Promise((r) => setTimeout(r, 10));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "UPDATE_LOGIN",
      id: "item-99",
      password: "newpass123",
    });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: "CLEAR_PENDING_LOGIN",
    });
  });

  it("handleFormSubmission records pending login in background service worker", async () => {
    // Setup form inputs
    const user = document.createElement("input");
    user.type = "text";
    user.value = "testuser@example.com";
    const pass = document.createElement("input");
    pass.type = "password";
    pass.value = "secretPassword123";

    (chrome.runtime.sendMessage as ReturnType<typeof vi.fn>).mockImplementation((msg) => {
      if (msg.type === "GET_MATCHING_LOGINS") {
        return Promise.resolve({ ok: true, data: [] });
      }
      return Promise.resolve({ ok: true });
    });

    await handleFormSubmission(user, pass);

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "RECORD_PENDING_LOGIN",
        username: "testuser@example.com",
        password: "secretPassword123",
        actionType: "save",
      })
    );

    // Prompt is mounted
    expect(document.querySelector(".myvault-toast")).toBeInTheDocument();
  });

  it("checkAndPromptPendingLogin hydrates prompt on new page if pending login exists", async () => {
    (chrome.runtime.sendMessage as ReturnType<typeof vi.fn>).mockImplementation((msg) => {
      if (msg.type === "GET_PENDING_LOGIN") {
        return Promise.resolve({
          ok: true,
          data: {
            username: "migrated_user",
            password: "migrated_pass",
            hostname: window.location.hostname,
            origin: window.location.origin,
            submittedUrl: "https://example.com/login?redirect=1",
            actionType: "save",
            timestamp: Date.now(),
          },
        });
      }
      return Promise.resolve({ ok: true });
    });

    await checkAndPromptPendingLogin();

    const toast = document.querySelector(".myvault-toast");
    expect(toast).toBeInTheDocument();
    expect(toast).toHaveTextContent(/migrated_user/i);
    expect(toast).toHaveTextContent(/save password to myvault\?/i);
  });

  it("normalizeLoginUrl removes transient auth paths and query params", () => {
    expect(normalizeLoginUrl("https://github.com/login?return_to=%2Fexplore")).toBe(
      "https://github.com"
    );
    expect(normalizeLoginUrl("http://localhost:3000/auth/signin?token=xyz#hash")).toBe(
      "http://localhost:3000"
    );
    expect(normalizeLoginUrl("https://sub.domain.com/app/dashboard")).toBe(
      "https://sub.domain.com"
    );
  });
});
