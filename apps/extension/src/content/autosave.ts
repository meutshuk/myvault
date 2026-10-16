import { matchesDomain } from "../lib/domain";
import type { DecryptedLogin, ExtensionResponse, PendingLogin } from "../lib/types";

export function promptSaveOrUpdate(
  type: "save" | "update",
  username: string,
  password: string,
  existingId?: string,
  targetOrigin?: string
): void {
  // Remove existing prompt if any
  document.querySelectorAll(".myvault-toast").forEach((el) => el.remove());

  const toast = document.createElement("div");
  toast.className = "myvault-toast";
  toast.setAttribute("role", "dialog");
  toast.setAttribute("aria-label", "MyVault Autosave");

  const title = type === "update" ? "Update password in MyVault?" : "Save password to MyVault?";
  const actionLabel = type === "update" ? "Update" : "Save";
  const hostname = window.location.hostname;
  const siteUrl = targetOrigin || window.location.origin || window.location.href;

  toast.innerHTML = `
    <div class="myvault-toast-header">
      <div class="myvault-toast-title">
        <span>🛡️</span> ${title}
      </div>
    </div>
    <div class="myvault-toast-body">
      Do you want to ${actionLabel.toLowerCase()} credentials for <span class="myvault-toast-user">${username || hostname}</span> on ${hostname}?
    </div>
    <div class="myvault-toast-actions">
      <button type="button" class="myvault-btn myvault-btn-secondary myvault-dismiss-btn">Never</button>
      <button type="button" class="myvault-btn myvault-btn-primary myvault-save-btn">${actionLabel}</button>
    </div>
  `;

  const dismissBtn = toast.querySelector<HTMLButtonElement>(".myvault-dismiss-btn");
  dismissBtn?.addEventListener("click", () => {
    toast.remove();
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      void chrome.runtime.sendMessage({ type: "CLEAR_PENDING_LOGIN" });
    }
  });

  const saveBtn = toast.querySelector<HTMLButtonElement>(".myvault-save-btn");
  saveBtn?.addEventListener("click", async () => {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }

    try {
      if (type === "update" && existingId) {
        await chrome.runtime.sendMessage({
          type: "UPDATE_LOGIN",
          id: existingId,
          password,
        });
      } else {
        await chrome.runtime.sendMessage({
          type: "SAVE_LOGIN",
          name: hostname,
          username,
          password,
          url: siteUrl,
        });
      }

      await chrome.runtime.sendMessage({ type: "CLEAR_PENDING_LOGIN" });

      toast.innerHTML = `
        <div class="myvault-toast-title" style="color: #78c9b7;">
          <span>✓</span> Password ${type === "update" ? "updated" : "saved"} to MyVault!
        </div>
      `;
      setTimeout(() => toast.remove(), 2000);
    } catch {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = actionLabel;
      }
    }
  });

  document.body.appendChild(toast);
}

export async function checkAndPromptPendingLogin(): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
  if (document.querySelector(".myvault-toast")) return;

  try {
    const res: ExtensionResponse<PendingLogin | null> = await chrome.runtime.sendMessage({
      type: "GET_PENDING_LOGIN",
    });

    if (res?.ok && res.data) {
      const pending = res.data;
      if (matchesDomain(pending.hostname, window.location.hostname)) {
        promptSaveOrUpdate(
          pending.actionType,
          pending.username,
          pending.password,
          pending.existingId,
          window.location.origin
        );
      }
    }
  } catch {
    // Ignore background communication errors
  }
}

export async function handleFormSubmission(
  userField: HTMLInputElement | null,
  passField: HTMLInputElement | null
): Promise<void> {
  const password = passField?.value?.trim() || "";
  const username = userField?.value?.trim() || "";

  if (!password || password.length < 3) return;
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;

  try {
    const res: ExtensionResponse<DecryptedLogin[]> = await chrome.runtime.sendMessage({
      type: "GET_MATCHING_LOGINS",
      url: window.location.href,
    });

    if (!res.ok || !res.data) return;

    const existingLogins = res.data;
    const matchSameUser = existingLogins.find(
      (item) => item.username.toLowerCase() === username.toLowerCase()
    );

    let actionType: "save" | "update" = "save";
    let existingId: string | undefined;

    if (matchSameUser) {
      if (matchSameUser.password === password) {
        // Unchanged password, do nothing
        return;
      }
      actionType = "update";
      existingId = matchSameUser.id;
    }

    // 1. Record pending login in background service worker so it survives navigation
    await chrome.runtime.sendMessage({
      type: "RECORD_PENDING_LOGIN",
      username,
      password,
      hostname: window.location.hostname,
      origin: window.location.origin,
      url: window.location.href,
      actionType,
      existingId,
    });

    // 2. Also prompt on current page immediately
    promptSaveOrUpdate(actionType, username, password, existingId, window.location.origin);
  } catch {
    // Background unavailable or error, ignore
  }
}

export function setupAutosave(): void {
  document.addEventListener("submit", (e) => {
    const form = e.target as HTMLFormElement;
    if (!form || !form.querySelector) return;
    const passField = form.querySelector<HTMLInputElement>('input[type="password"]');
    const userField = form.querySelector<HTMLInputElement>(
      'input[type="text"], input[type="email"], input[name*="user"], input[name*="login"], input[name*="email"]'
    );
    if (passField) {
      void handleFormSubmission(userField, passField);
    }
  });

  // Also listen for Enter key in password fields
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      const input = e.target as HTMLInputElement;
      if (input.type === "password") {
        const form = input.form;
        const userField = form
          ? form.querySelector<HTMLInputElement>(
              'input[type="text"], input[type="email"], input[name*="user"], input[name*="login"]'
            )
          : null;
        void handleFormSubmission(userField, input);
      }
    }
  });

  // Listen for SPA route changes
  const onSpaNavigation = () => {
    void checkAndPromptPendingLogin();
  };
  window.addEventListener("popstate", onSpaNavigation);

  // Monkey-patch pushState & replaceState for SPA frameworks
  if (typeof history !== "undefined") {
    const origPush = history.pushState;
    if (typeof origPush === "function") {
      history.pushState = function (...args) {
        const res = origPush.apply(this, args);
        onSpaNavigation();
        return res;
      };
    }
    const origReplace = history.replaceState;
    if (typeof origReplace === "function") {
      history.replaceState = function (...args) {
        const res = origReplace.apply(this, args);
        onSpaNavigation();
        return res;
      };
    }
  }
}
