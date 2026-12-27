import { useEffect, useState } from "react";

import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { api } from "../../lib/ipc";
import { useUpdate } from "./useUpdate";

type Props = {
  autoCheck: boolean;
  onAutoCheckChange: (value: boolean) => void;
};

/** Settings row group for updates: the version, a manual check and the launch-check switch. */
export function UpdateSettings({ autoCheck, onAutoCheckChange }: Props) {
  const { state, check, install } = useUpdate();
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    api
      .appVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);

  const busy = state.phase === "checking" || state.phase === "installing";

  return (
    <div className="settings-rows" aria-label="Updates">
      <div className="settings-row">
        <div>
          <p className="settings-label">Version{version ? ` ${version}` : ""}</p>
          <p className="settings-help" role="status">
            {state.phase === "checking" && "Checking…"}
            {state.phase === "current" && "You have the latest version."}
            {state.phase === "available" && `Version ${state.info.version} is available.`}
            {state.phase === "installing" && "Installing. MyVault will restart and lock."}
            {state.phase === "idle" && "Installing an update restarts MyVault and locks the vault."}
            {state.phase === "error" && <ErrorText as="span">{state.message}</ErrorText>}
          </p>
        </div>
        {state.phase === "available" || state.phase === "installing" ? (
          <Button variant="primary" disabled={busy} onClick={() => void install(state.info)}>
            Install and restart
          </Button>
        ) : (
          <Button disabled={busy} onClick={() => void check()}>
            Check for updates
          </Button>
        )}
      </div>
      <div className="settings-row">
        <div>
          <label className="settings-label" htmlFor="setting-auto_update_check">
            Check for updates at launch
          </label>
          <p className="settings-help">
            Each check tells GitHub this device’s IP address. Nothing from your vault is sent.
          </p>
        </div>
        <input
          id="setting-auto_update_check"
          type="checkbox"
          className="switch"
          checked={autoCheck}
          onChange={(event) => onAutoCheckChange(event.target.checked)}
        />
      </div>
    </div>
  );
}
