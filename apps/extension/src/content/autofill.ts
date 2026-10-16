import type { DecryptedLogin, ExtensionResponse } from "../lib/types";

export function findLoginFields(root: Document | HTMLElement = document): {
  usernameFields: HTMLInputElement[];
  passwordFields: HTMLInputElement[];
} {
  const passwordFields = Array.from(
    root.querySelectorAll<HTMLInputElement>('input[type="password"]:not([disabled])')
  );

  const usernameFields: HTMLInputElement[] = [];

  for (const pw of passwordFields) {
    const form = pw.form;
    if (form) {
      const candidates = Array.from(
        form.querySelectorAll<HTMLInputElement>(
          'input[type="text"], input[type="email"], input[name*="user"], input[name*="login"], input[name*="email"], input[autocomplete*="username"]'
        )
      );
      if (candidates.length > 0) {
        usernameFields.push(candidates[candidates.length - 1]);
      }
    } else {
      // Find previous input before this password input in DOM
      const allInputs = Array.from(root.querySelectorAll<HTMLInputElement>("input"));
      const pwIdx = allInputs.indexOf(pw);
      for (let i = pwIdx - 1; i >= 0; i--) {
        const inp = allInputs[i];
        if (inp.type === "text" || inp.type === "email" || !inp.type) {
          usernameFields.push(inp);
          break;
        }
      }
    }
  }

  return { usernameFields, passwordFields };
}

export function fillCredentials(
  userField: HTMLInputElement | null,
  passField: HTMLInputElement | null,
  login: DecryptedLogin
): void {
  const dispatchEvents = (el: HTMLInputElement) => {
    el.dispatchEvent(new Event("focus", { bubbles: true }));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  };

  if (userField && login.username) {
    userField.value = login.username;
    dispatchEvents(userField);
  }

  if (passField && login.password) {
    passField.value = login.password;
    dispatchEvents(passField);
  }
}

export function setupAutofill(): void {
  const { usernameFields, passwordFields } = findLoginFields();
  const allFields = Array.from(new Set([...usernameFields, ...passwordFields]));

  for (const field of allFields) {
    if (field.dataset.myvaultInjected === "true") continue;
    field.dataset.myvaultInjected = "true";

    // Wrap field in relative container if needed
    const wrapper = document.createElement("div");
    wrapper.className = "myvault-field-wrapper";
    field.parentNode?.insertBefore(wrapper, field);
    wrapper.appendChild(field);

    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "myvault-badge-btn";
    badge.title = "MyVault Autofill";
    badge.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5fb3a1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;

    wrapper.appendChild(badge);

    const showDropdown = async () => {
      // Remove any existing dropdowns
      document.querySelectorAll(".myvault-dropdown").forEach((el) => el.remove());

      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;

      const res: ExtensionResponse<DecryptedLogin[]> = await chrome.runtime.sendMessage({
        type: "GET_MATCHING_LOGINS",
        url: window.location.href,
      });

      if (!res.ok || !res.data || res.data.length === 0) return;

      const dropdown = document.createElement("div");
      dropdown.className = "myvault-dropdown";

      const header = document.createElement("div");
      header.className = "myvault-dropdown-header";
      header.innerHTML = `<span>🛡️ MyVault Logins</span>`;
      dropdown.appendChild(header);

      for (const item of res.data) {
        const itemBtn = document.createElement("button");
        itemBtn.type = "button";
        itemBtn.className = "myvault-dropdown-item";
        itemBtn.innerHTML = `
          <span class="myvault-item-title">${item.name}</span>
          <span class="myvault-item-user">${item.username}</span>
        `;
        itemBtn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          const targetForm = field.form;
          let userTarget: HTMLInputElement | null = null;
          let passTarget: HTMLInputElement | null = null;

          if (targetForm) {
            passTarget = targetForm.querySelector<HTMLInputElement>('input[type="password"]');
            userTarget = targetForm.querySelector<HTMLInputElement>(
              'input[type="text"], input[type="email"]'
            );
          } else {
            passTarget = field.type === "password" ? field : null;
            userTarget = field.type !== "password" ? field : null;
          }

          fillCredentials(userTarget, passTarget, item);
          dropdown.remove();
        });
        dropdown.appendChild(itemBtn);
      }

      wrapper.appendChild(dropdown);

      const closeHandler = (e: MouseEvent) => {
        if (!wrapper.contains(e.target as Node)) {
          dropdown.remove();
          document.removeEventListener("mousedown", closeHandler);
        }
      };
      document.addEventListener("mousedown", closeHandler);
    };

    badge.addEventListener("click", (e) => {
      e.preventDefault();
      void showDropdown();
    });
  }
}
