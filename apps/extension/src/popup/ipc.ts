// The popup's only way to the vault: messages to the background, which checks who is asking.
// The popup holds no keys and no decrypted items beyond what it is showing right now.
import { browser } from "wxt/browser";

import type { IndexEntry } from "../background/index";
import type { TrashEntry } from "../background/items";
import type { ExtensionMessage, Reply } from "../background/messages";
import type { Settings } from "../background/settings";
import type { SyncReport, SyncStatus } from "../background/sync";

export type { IndexEntry, Settings, SyncReport, SyncStatus, TrashEntry };

export type VaultState = "signed_out" | "locked" | "unlocked";
export type Status = { state: VaultState; email: string | null; sync: SyncStatus };

export class IpcError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "IpcError";
  }
}

type Distribute<T> = T extends unknown ? T : never;
type Message = Distribute<ExtensionMessage>;

export async function send<T>(message: Message): Promise<T> {
  let reply: Reply<T> | undefined;
  try {
    reply = (await browser.runtime.sendMessage(message)) as Reply<T> | undefined;
  } catch {
    throw new IpcError("unavailable"); // the background could not be reached
  }
  if (!reply) throw new IpcError("unavailable");
  if (!reply.ok) throw new IpcError(reply.error);
  return reply.data;
}

/** The text a person sees for each failure. Nothing here says which part was wrong in a way
 *  that helps a guesser: a wrong email and a wrong password read the same. */
export function describeError(code: string): string {
  switch (code) {
    case "invalid_credentials":
      return "That email and password don't match. Check them and try again.";
    case "wrong_password":
      return "That master password is wrong.";
    case "no_account":
      return "No account on this server for that email. Create one in the MyVault desktop app first.";
    case "network":
      return "Can't reach the sync server. Check your connection and try again.";
    case "server":
      return "The sync server had a problem. Try again in a moment.";
    case "revoked":
      return "You were signed out because the master password changed. Sign in again.";
    case "invalid_item":
      return "Some of those details aren't valid. Check the name, card number, expiry and one-time secret.";
    case "invalid_totp":
      return "That isn't a valid one-time secret. Paste the setup key or the otpauth:// link.";
    case "locked":
      return "The vault is locked.";
    case "unavailable":
      return "MyVault is still starting. Try again in a moment.";
    default:
      return "Something went wrong. Try again.";
  }
}
