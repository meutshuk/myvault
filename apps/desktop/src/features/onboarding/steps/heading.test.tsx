import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { welcomeHeading } from "./heading";

describe("welcomeHeading", () => {
  it("has a title for every step of creating an account", () => {
    const titles = (["email", "otp", "password", "kit"] as const).map(
      (step) => welcomeHeading({ creating: true, step }, "me@example.com").title,
    );
    expect(titles).toEqual([
      "Enter your email",
      "Check your email",
      "Set master password",
      "Save your recovery kit",
    ]);
  });

  it("has a title for each step of signing in", () => {
    expect(welcomeHeading({ creating: false, step: "email" }, "").title).toBe("Sign in");
    expect(welcomeHeading({ creating: false, step: "password" }, "me@example.com").title).toBe("Welcome back");
  });

  it("names the trimmed email where the person needs to know which one", () => {
    const code = render(<>{welcomeHeading({ creating: true, step: "otp" }, "  me@example.com ").sub}</>);
    expect(code.container.querySelector("strong")).toHaveTextContent("me@example.com");
    const back = render(<>{welcomeHeading({ creating: false, step: "password" }, " me@example.com").sub}</>);
    expect(back.container.querySelector("strong")).toHaveTextContent("me@example.com");
  });
});
