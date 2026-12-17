import { toMessage } from "../../lib/ipc";

/**
 * What went wrong when a recovery key could not be activated, in words for the person.
 *
 * `locked` and `expired` mean the key was thrown away on purpose, so trying again will not
 * help: the vault locked, or the key waited too long. The rest can be tried again.
 */
export type ActivationProblem = {
  kind: "locked" | "expired" | "retry";
  message: string;
};

export function explainActivation(error: unknown): ActivationProblem {
  switch (toMessage(error)) {
    case "vault is locked":
      return {
        kind: "locked",
        message: "Your vault locked while you were away, so this key was discarded for your safety.",
      };
    case "invalid input":
      return {
        kind: "expired",
        message: "This key waited too long to be saved, so it was discarded for your safety.",
      };
    case "could not reach the sync server":
      return {
        kind: "retry",
        message: "Couldn’t reach the server. Check your connection and try again.",
      };
    case "invalid master password":
    case "invalid email or master password":
      return {
        kind: "retry",
        message:
          "The server doesn’t recognise this device’s sign-in. Sign out and back in, then make a new recovery kit.",
      };
    default:
      return { kind: "retry", message: toMessage(error) };
  }
}

/** Why a new recovery key could not be made. */
export function explainCreate(error: unknown): string {
  switch (toMessage(error)) {
    case "invalid master password":
      return "That isn’t your current master password.";
    case "invalid input":
      return "A recovery kit belongs to a MyVault account. Sign in to one under Account and devices first.";
    case "vault is locked":
      return "Your vault is locked. Unlock it and try again.";
    default:
      return toMessage(error);
  }
}

/** Why the kit file could not be saved. */
export function explainSave(error: unknown): string {
  switch (toMessage(error)) {
    case "could not read or write that file":
      return "Couldn’t save the file there. Choose another place.";
    case "vault is locked":
      return "Your vault locked, so the key was discarded. Unlock it and make a new recovery kit.";
    case "invalid input":
      return "This key waited too long to be saved, so it was discarded for your safety.";
    default:
      return toMessage(error);
  }
}

/**
 * Why a recovery key was not accepted. A wrong key, an unknown email and an account with no
 * recovery kit all read the same, as they do to the server: it will not say which.
 */
export function explainRecoveryCheck(error: unknown): string {
  switch (toMessage(error)) {
    case "invalid recovery key":
    case "invalid input":
      return "That email and recovery key don’t match. Check them against your recovery kit and try again.";
    case "this account belongs to a different vault on this device":
      return "This device already holds a different vault. Remove it from this device first, then reset the password for this account.";
    case "could not reach the sync server":
      return "Couldn’t reach the server. Check your connection and try again.";
    default:
      return toMessage(error);
  }
}

/** Why the new master password could not be set. `restart` means the key has to be entered again. */
export type ResetProblem = { restart: boolean; message: string };

export function explainRecoveryComplete(error: unknown): ResetProblem {
  switch (toMessage(error)) {
    case "invalid recovery key":
      return {
        restart: true,
        message:
          "This recovery key no longer works. It may already have been used: look for a newer kit.",
      };
    case "invalid input":
      return {
        restart: true,
        message: "That took too long, so the recovery key was forgotten for your safety. Enter it again.",
      };
    case "this account belongs to a different vault on this device":
      return {
        restart: true,
        message:
          "This device already holds a different vault. Remove it from this device first, then reset the password for this account.",
      };
    case "could not reach the sync server":
      return { restart: false, message: "Couldn’t reach the server. Check your connection and try again." };
    default:
      return { restart: false, message: toMessage(error) };
  }
}
