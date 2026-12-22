import { useEffect, useRef, useState } from "react";

import { AuthLayout } from "./features/lock/AuthLayout";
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
import { ErrorText } from "./components/ErrorText";
import { isAndroid } from "./lib/platform";
import { MobileShell } from "./mobile/MobileShell";
import { useAutofillPending } from "./mobile/useAutofillPending";
import { FillPicker, SaveLogin } from "./mobile/AutofillFlow";
import { UpdateNotice } from "./features/update/UpdateNotice";

export default function App() {
  return (
    <>
      <AppContent />
      <UpdateNotice />
    </>
  );
}

function AppContent() {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lockReason, setLockReason] = useState<"idle" | "manual" | "background" | "screen_off" | null>(null);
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
    const unlisten = onVaultLocked((cause) => {
      if (unlockedRef.current) setLockReason(cause);
      setStatus((current) => (current ? { ...current, unlocked: false } : current));
    });
    return () => {
      unlisten.then((off) => off());
    };
  }, []);

  useEffect(() => {
    const unlisten = onVaultLoggedOut((email) => {
      setStatus({ exists: false, unlocked: false });
      try {
        if (email) localStorage.setItem("myvault:last_email", email);
        // No email means there is no account to come back to, as after deleting it.
        else localStorage.removeItem("myvault:last_email");
      } catch {
        // ignore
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
      <AuthLayout title="The vault couldn’t be opened">
        <ErrorText>
          {error}
        </ErrorText>
      </AuthLayout>
    );
  }

  if (!status) {
    return (
      <div className="auth-loading">
        <p className="muted">Opening vault…</p>
      </div>
    );
  }

  if (!status.unlocked) {
    if (!status.exists) {
      return (
        <WelcomeScreen
          onUnlocked={() => setStatus({ exists: true, unlocked: true })}
          onLocked={() => setStatus({ exists: true, unlocked: false })}
        />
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

  if (isAndroid()) {
    return (
      <MobileApp
        settings={settings}
        onSettingsChanged={setSettings}
        onLocked={() => {
          setLockReason("manual");
          setStatus({ exists: true, unlocked: false });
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

type MobileAppProps = {
  settings: Settings | null;
  onSettingsChanged: (next: Settings) => void;
  onLocked: () => void;
};

/**
 * The phone, once unlocked. When another app asked to be filled, or a login was typed in
 * one, that comes first; finishing or cancelling it returns to the normal screens.
 */
function MobileApp({ settings, onSettingsChanged, onLocked }: MobileAppProps) {
  const [pending, clear] = useAutofillPending();
  if (pending.kind === "fill") return <FillPicker request={pending.request} onDone={clear} />;
  if (pending.kind === "save") return <SaveLogin offer={pending.offer} onDone={clear} />;
  return <MobileShell settings={settings} onSettingsChanged={onSettingsChanged} onLocked={onLocked} />;
}
