import { describe, expect, it, vi } from "vitest";
import { fillCredentials, findLoginFields } from "../src/content/autofill";
import type { DecryptedLogin } from "../src/lib/types";

describe("Extension Autofill", () => {
  it("detects username and password fields in forms", () => {
    document.body.innerHTML = `
      <form id="login-form">
        <input type="text" name="username" id="user" />
        <input type="password" name="password" id="pass" />
        <button type="submit">Sign In</button>
      </form>
    `;

    const { usernameFields, passwordFields } = findLoginFields(document);
    expect(usernameFields.length).toBe(1);
    expect(passwordFields.length).toBe(1);
    expect(usernameFields[0].id).toBe("user");
    expect(passwordFields[0].id).toBe("pass");
  });

  it("populates inputs and dispatches synthetic input and change events", () => {
    document.body.innerHTML = `
      <form>
        <input type="text" id="user" />
        <input type="password" id="pass" />
      </form>
    `;

    const userInput = document.getElementById("user") as HTMLInputElement;
    const passInput = document.getElementById("pass") as HTMLInputElement;

    const inputListener = vi.fn();
    const changeListener = vi.fn();
    userInput.addEventListener("input", inputListener);
    passInput.addEventListener("change", changeListener);

    const login: DecryptedLogin = {
      id: "1",
      name: "GitHub",
      username: "alice",
      password: "secretpassword123",
      urls: [],
      notes: "",
      updated_at: "",
    };

    fillCredentials(userInput, passInput, login);

    expect(userInput.value).toBe("alice");
    expect(passInput.value).toBe("secretpassword123");
    expect(inputListener).toHaveBeenCalled();
    expect(changeListener).toHaveBeenCalled();
  });
});
