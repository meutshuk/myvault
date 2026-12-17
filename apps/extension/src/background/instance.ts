import { createApi } from "./api";
import { DEVICE_NAME, SYNC_URL } from "./config";
import { getCore } from "./core";
import { VaultSession } from "./session";

/** The one vault session of the background context. */
export const vault = new VaultSession({
  api: createApi({ baseUrl: SYNC_URL }),
  core: getCore,
  deviceName: DEVICE_NAME,
});
