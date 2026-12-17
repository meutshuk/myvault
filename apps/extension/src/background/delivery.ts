// Getting a message into a page frame, and getting our script into a page that lacks it.
//
// A page only has our content script if the browser let it run there: Firefox asks the person
// to allow websites first, and a tab that was open before the extension was installed or
// reloaded never got one. Sending to such a tab fails, and the caller needs to know so it can
// say so instead of looking like nothing happened.
import { browser } from "wxt/browser";

type Api = {
  tabs: { sendMessage(tabId: number, message: unknown, options: { frameId: number }): Promise<unknown> };
  scripting: { executeScript(injection: { target: { tabId: number; frameIds: number[] }; files: string[] }): Promise<unknown> };
  runtime: { getManifest(): { content_scripts?: { js?: string[] }[] } };
};

/** The built content script's path, read from the manifest so it cannot drift from the build. */
export function contentScriptFile(api: Pick<Api, "runtime">): string | null {
  const script = api.runtime.getManifest().content_scripts?.find((entry) => (entry.js?.length ?? 0) > 0);
  return script?.js?.[0] ?? null;
}

export function createDelivery(api: Api = browser as unknown as Api) {
  return {
    /** Sends to one frame of a tab. False when nothing there is listening (no content script). */
    async deliver(tabId: number, frameId: number, message: unknown): Promise<boolean> {
      try {
        await api.tabs.sendMessage(tabId, message, { frameId });
        return true;
      } catch {
        return false;
      }
    },

    /**
     * Runs our content script in the top frame of a tab. It works where the browser has not let
     * the script run by itself, as long as the person just acted on this tab (a click on the
     * toolbar button, the shortcut or the right-click menu all grant that). False if refused.
     */
    async inject(tabId: number): Promise<boolean> {
      const file = contentScriptFile(api);
      if (!file) return false;
      try {
        await api.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: [file] });
        return true;
      } catch {
        return false;
      }
    },
  };
}
