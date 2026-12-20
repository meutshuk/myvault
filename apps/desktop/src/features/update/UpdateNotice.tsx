import { useEffect } from "react";

import { Button } from "../../components/Button";
import { api } from "../../lib/ipc";
import { isAndroid } from "../../lib/platform";
import { useUpdate } from "./useUpdate";
import "./update.css";

/**
 * Looks for a newer version once when the app starts (unless the person turned that off)
 * and offers it in the corner. Stays silent when there is nothing new or the check fails:
 * the Settings screen is where a failure is shown.
 */
export function UpdateNotice() {
  const { state, check, install, dismiss } = useUpdate();

  useEffect(() => {
    if (isAndroid()) return;
    let cancelled = false;
    api
      .settingsGet()
      .then((settings) => {
        if (!cancelled && settings?.auto_update_check) void check();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [check]);

  if (state.phase !== "available" && state.phase !== "installing") return null;
  const installing = state.phase === "installing";

  return (
    <aside className="update-notice" role="status" aria-label="Update available">
      <p className="update-notice-title">MyVault {state.info.version} is available</p>
      <p className="update-notice-text">
        {installing
          ? "Installing. MyVault will restart and lock."
          : "Installing restarts MyVault and locks the vault."}
      </p>
      <div className="update-notice-actions">
        <Button variant="primary" size="small" disabled={installing} onClick={() => void install(state.info)}>
          {installing ? "Installing…" : "Install and restart"}
        </Button>
        {!installing && (
          <Button variant="quiet" size="small" onClick={dismiss}>
            Later
          </Button>
        )}
      </div>
    </aside>
  );
}
