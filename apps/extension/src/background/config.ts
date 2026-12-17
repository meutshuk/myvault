/** The sync server this build talks to. Fixed at build time (WXT_MYVAULT_SYNC_URL). */
export const SYNC_URL: string = (import.meta.env.WXT_MYVAULT_SYNC_URL as string | undefined) ?? "http://127.0.0.1:8000";

/** The name the server shows in the user's device list. */
export const DEVICE_NAME: string = import.meta.env.FIREFOX ? "MyVault for Firefox" : "MyVault for Chrome";
