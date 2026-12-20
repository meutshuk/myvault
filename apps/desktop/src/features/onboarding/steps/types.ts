export type CreateStep = "email" | "otp" | "password" | "kit";
export type SigninStep = "email" | "password";

/** What the screen is waiting on, so each step can word its own button while it works. */
export type Busy = "code" | "verify" | "connect" | "hint" | "prelogin";
