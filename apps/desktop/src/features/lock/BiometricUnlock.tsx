import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import { api, type DeviceUnlockDenied, type DeviceUnlockOutcome, type DeviceUnlockStatus } from "../../lib/ipc";

type Props = {
  onUnlocked: () => void;
};

const DENIED_HINTS: Record<DeviceUnlockDenied, string> = {
  expired: "It has been a week since you last typed your master password. Type it to use biometrics again.",
  restarted: "The phone restarted. Type your master password once to use biometrics again.",
  too_many_failures: "Biometric unlock is off after too many attempts. Type your master password.",
};

const MESSAGES: Partial<Record<DeviceUnlockOutcome, string>> = {
  failed: "That wasn’t recognised. Try again, or type your master password.",
  password_required: "Biometric unlock is off. Type your master password.",
  invalidated:
    "Your phone’s fingerprints or face changed, so biometric unlock was turned off. Type your master password, then turn it on again in Settings.",
};

/**
 * Unlock with a fingerprint or face, on phones where that is turned on. The prompt opens by
 * itself once when the screen appears; the button opens it again. Renders nothing elsewhere.
 */
export function BiometricUnlock({ onUnlocked }: Props) {
  const [status, setStatus] = useState<DeviceUnlockStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const prompted = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await api.deviceUnlockStatus());
    } catch {
      setStatus(null);
    }
  }, []);

  const unlock = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await api.deviceUnlockUnlock();
      if (outcome === "unlocked") {
        onUnlocked();
        return;
      }
      setMessage(MESSAGES[outcome] ?? null);
      if (outcome === "password_required" || outcome === "invalidated") await refresh();
    } catch {
      setMessage("Couldn’t use biometrics. Type your master password.");
    } finally {
      setBusy(false);
    }
  }, [onUnlocked, refresh]);

  useEffect(() => {
    let active = true;
    api
      .deviceUnlockStatus()
      .then((loaded) => {
        if (!active) return;
        setStatus(loaded);
        if (loaded.usable && !prompted.current) {
          prompted.current = true;
          void unlock();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [unlock]);

  if (!status?.enabled && !message) return null;

  return (
    <div className="auth-biometric">
      {status?.usable && (
        <Button variant="tonal" size="large" className="auth-wide" onClick={() => void unlock()} disabled={busy}>
          <Icon name="unlock" />
          Unlock with fingerprint or face
        </Button>
      )}
      {status?.enabled && !status.usable && status.denied && (
        <p className="muted auth-biometric-note">{DENIED_HINTS[status.denied]}</p>
      )}
      {message && (
        <p className="muted auth-biometric-note" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
