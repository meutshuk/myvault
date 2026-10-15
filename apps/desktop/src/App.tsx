import { useEffect, useState } from "react";

import { LockScreen } from "./features/lock/LockScreen";
import { WelcomeScreen } from "./features/onboarding/WelcomeScreen";
import { VaultShell } from "./features/vault/VaultShell";
import {
  api,
  onVaultLocked,
  onVaultLoggedOut,
  toMessage,
  type Settings,
  type VaultStatus,
} from "./lib/ipc";

export default function App() {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .vaultStatus()
      .then(setStatus)
      .catch((err) => setError(toMessage(err)));
  }, []);

  useEffect(() => {
    const unlisten = onVaultLocked(() => {
      setStatus((current) => (current ? { ...current, unlocked: false } : current));
    });
    return () => {
      unlisten.then((off) => off());
    };
  }, []);

  useEffect(() => {
    const unlisten = onVaultLoggedOut((email) => {
      setStatus({ exists: false, unlocked: false });
      if (email) {
        try {
          localStorage.setItem("myvault:last_email", email);
        } catch {
          // ignore
        }
      }
    });
    return () => {
      unlisten.then((off) => off());
    };
  }, []);

  useEffect(() => {
    if (status?.unlocked) {
      api
        .settingsGet()
        .then(setSettings)
        .catch(() => setSettings(null));
    }
  }, [status?.unlocked]);

  if (error) {
    return (
      <div className="lock-screen">
        <div className="lock-panel">
          <h1 className="wordmark">MyVault</h1>
          <p className="error-text">{error}</p>
        </div>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="lock-screen">
        <p className="muted">Opening vault…</p>
      </div>
    );
  }

  if (!status.unlocked) {
    if (!status.exists) {
      return (
        <WelcomeScreen onUnlocked={() => setStatus({ exists: true, unlocked: true })} />
      );
    }
    return (
      <LockScreen onUnlocked={() => setStatus({ exists: true, unlocked: true })} />
    );
  }

  return (
    <VaultShell
      settings={settings}
      onLocked={() => setStatus({ exists: true, unlocked: false })}
    />
  );
}
