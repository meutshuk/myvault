import { useCallback, useEffect, useState } from "react";

import { ErrorText } from "../components/ErrorText";
import { Icon } from "../components/Icon";
import { api, toMessage, type DeviceUnlockStatus } from "../lib/ipc";

/**
 * The switch for fingerprint or face unlock. Turning it on asks for a biometric right away,
 * so the person proves it works; turning it off removes the stored key. The master password
 * stays the only way back in after a restart, a week, or five wrong tries.
 */
export function BiometricCard() {
  const [status, setStatus] = useState<DeviceUnlockStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api
      .deviceUnlockStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    refresh();
    // Fingerprints can be added in Android's settings and the person comes straight back.
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (next) await api.deviceUnlockEnable();
      else await api.deviceUnlockDisable();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
      refresh();
    }
  }

  if (!status) return null;

  return (
    <section className="card m-biometric" aria-labelledby="biometric-title">
      <div className="m-autofill-head">
        <Icon name="shieldCheck" size={20} />
        <h2 id="biometric-title" className="m-card-title">
          Unlock with fingerprint or face
        </h2>
      </div>
      <label className="checkbox m-biometric-switch">
        <input
          type="checkbox"
          role="switch"
          checked={status.enabled}
          disabled={busy || (!status.supported && !status.enabled)}
          onChange={(event) => void toggle(event.target.checked)}
        />
        <span>{status.enabled ? "On" : "Off"}</span>
      </label>
      <p className="settings-help">
        {status.supported || status.enabled
          ? "Open MyVault with a strong fingerprint or face instead of typing your master password. You still type it after the phone restarts, after a week, after five wrong tries, and whenever fingerprints or faces are added or removed."
          : "Add a fingerprint or face in Android’s settings to use this. A screen-lock PIN alone is not enough."}
      </p>
      {error && <ErrorText>{error}</ErrorText>}
    </section>
  );
}
