import { browser } from "wxt/browser";

export type Settings = {
  /** Minutes of inactivity before the vault locks. 0 means only when the browser exits. */
  autoLockMinutes: number;
  /** Lock when the computer locks or the screen saver starts. */
  lockOnSystemLock: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  autoLockMinutes: 15,
  lockOnSystemLock: true,
};

const KEY = "settings";

export async function getSettings(): Promise<Settings> {
  const stored = (await browser.storage.local.get(KEY))[KEY] as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function updateSettings(change: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...change };
  await browser.storage.local.set({ [KEY]: next });
  return next;
}
