import { useCallback, useState } from "react";

import { api, toMessage, type UpdateInfo } from "../../lib/ipc";

export type UpdateState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "current" }
  | { phase: "available"; info: UpdateInfo }
  | { phase: "installing"; info: UpdateInfo }
  | { phase: "error"; message: string };

/** Asks the Rust core for a newer version and installs it. The webview never sees a URL. */
export function useUpdate() {
  const [state, setState] = useState<UpdateState>({ phase: "idle" });

  const check = useCallback(async () => {
    setState({ phase: "checking" });
    try {
      const info = await api.updateCheck();
      setState(info ? { phase: "available", info } : { phase: "current" });
      return info;
    } catch (error) {
      setState({ phase: "error", message: toMessage(error) });
      return null;
    }
  }, []);

  const install = useCallback(async (info: UpdateInfo) => {
    setState({ phase: "installing", info });
    try {
      // On success the app restarts, so this call normally never returns.
      await api.updateInstall();
    } catch (error) {
      setState({ phase: "error", message: toMessage(error) });
    }
  }, []);

  const dismiss = useCallback(() => setState({ phase: "idle" }), []);

  return { state, check, install, dismiss };
}
