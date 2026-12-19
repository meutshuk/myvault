import type { PasswordOptions } from "./ipc";

/** What the generator starts with: 20 characters from every set. */
export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = {
  length: 20,
  uppercase: true,
  lowercase: true,
  digits: true,
  symbols: true,
};
