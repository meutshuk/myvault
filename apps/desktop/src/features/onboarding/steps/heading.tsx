import type { ReactNode } from "react";

import type { CreateStep, SigninStep } from "./types";

type Where = { creating: true; step: CreateStep } | { creating: false; step: SigninStep };

/** The title and the line under it for each step of creating an account or signing in. */
export function welcomeHeading(where: Where, email: string): { title: string; sub: ReactNode } {
  const who = email.trim();
  if (where.creating) {
    switch (where.step) {
      case "email":
        return { title: "Enter your email", sub: "We’ll send a 6-digit code to confirm it’s yours." };
      case "otp":
        return {
          title: "Check your email",
          sub: (
            <>
              We sent a 6-digit code to <strong>{who}</strong>.
            </>
          ),
        };
      case "password":
        return {
          title: "Set master password",
          sub: "It derives your encryption key on this device and never leaves it.",
        };
      case "kit":
        return {
          title: "Save your recovery kit",
          sub: "It’s the only way back in if you ever forget your master password.",
        };
    }
  }
  if (where.step === "email") {
    return { title: "Sign in", sub: "Passwords, SSH keys, hosts and notes, decrypted only on your device." };
  }
  return {
    title: "Welcome back",
    sub: (
      <>
        Enter the master password for <strong>{who}</strong>.
      </>
    ),
  };
}
