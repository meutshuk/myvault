import { useEffect, useRef, useState } from "react";

import { Icon } from "./components/Icon";
import "./features/lock/auth.css";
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
  const [lockReason, setLockReason] = useState<"idle" | "manual" | null>(null);
  const unlockedRef = useRef(false);

  useEffect(() => {
    unlockedRef.current = status?.unlocked ?? false;
  }, [status?.unlocked]);

  useEffect(() => {
    api
      .vaultStatus()
      .then(setStatus)
      .catch((err) => setError(toMessage(err)));
  }, []);

  useEffect(() => {
    // The Rust core reports locks it starts itself, which means the idle timer.
    const unlisten = onVaultLocked(() => {
      if (unlockedRef.current) setLockReason("idle");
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
      <div className="auth-screen">
        <main className="auth-panel">
          <div className="auth-brand">
            <span className="brand-mark" aria-hidden="true">
              <Icon name="lock" strokeWidth={2} />
            </span>
            <span className="brand-name">MyVault</span>
          </div>
          <h1 className="auth-title">The vault couldn’t be opened</h1>
          <p className="error-text" role="alert">
            {error}
          </p>
        </main>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="auth-screen">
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
      <LockScreen
        lockReason={lockReason}
        autoLockSecs={settings?.auto_lock_secs}
        onUnlocked={() => {
          setLockReason(null);
          setStatus({ exists: true, unlocked: true });
        }}
      />
    );
  }

  return (
    <VaultShell
      settings={settings}
      onLocked={() => {
        setLockReason("manual");
        setStatus({ exists: true, unlocked: false });
      }}
      onSettingsChanged={setSettings}
    />
  );
}
