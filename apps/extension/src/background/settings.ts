import { browser } from "wxt/browser";

import type { MatchMode } from "./match";

export type Settings = {
  /** Minutes of inactivity before the vault locks. 0 means only when the browser exits. */
  autoLockMinutes: number;
  /** Lock when the computer locks or the screen saver starts. */
  lockOnSystemLock: boolean;
  /** How closely a page has to match the address saved on a login. */
  matchMode: MatchMode;
};

export const DEFAULT_SETTINGS: Settings = {
  autoLockMinutes: 15,
  lockOnSystemLock: true,
  matchMode: "base_domain",
};

const KEY = "settings";

export async function getSettings(): Promise<Settings> {
  const stored = (await browser.storage.local.get(KEY))[KEY] as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...stored };
}

/** Keeps only known settings with valid values, so a message cannot store anything else. */
export function sanitize(change: Partial<Settings>): Partial<Settings> {
  const clean: Partial<Settings> = {};
  const minutes = change.autoLockMinutes;
  if (typeof minutes === "number" && Number.isInteger(minutes) && minutes >= 0 && minutes <= 24 * 60) {
    clean.autoLockMinutes = minutes;
  }
  if (typeof change.lockOnSystemLock === "boolean") clean.lockOnSystemLock = change.lockOnSystemLock;
  if (change.matchMode === "base_domain" || change.matchMode === "host" || change.matchMode === "exact") {
    clean.matchMode = change.matchMode;
  }
  return clean;
}

export async function updateSettings(change: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...sanitize(change) };
  await browser.storage.local.set({ [KEY]: next });
  return next;
}
