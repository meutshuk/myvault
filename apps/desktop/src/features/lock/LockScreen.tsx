import { useEffect, useState, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { PasswordField } from "../../components/PasswordField";
import { Button } from "../../components/Button";
import { ErrorText } from "../../components/ErrorText";
import { formatDuration } from "../../lib/format";
import { api, toMessage, type SyncStatus } from "../../lib/ipc";
import { RecoveryFlow } from "../recovery/RecoveryFlow";
import { BiometricUnlock } from "./BiometricUnlock";
import { SignOutConfirm } from "../sync/SignOutConfirm";
import { AuthLayout, RecoveryKeyLink } from "./AuthLayout";

type Props = {
  onUnlocked: () => void;
  /** Why the vault locked, when it happened in this run of the app. */
  lockReason?: "idle" | "manual" | "background" | "screen_off" | null;
  autoLockSecs?: number;
};

function serverHost(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function LockScreen({ onUnlocked, lockReason = null, autoLockSecs }: Props) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<SyncStatus | null>(null);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [recovering, setRecovering] = useState(false);

  const canSubmit = password.length > 0 && !busy;

  useEffect(() => {
    let active = true;
    api
      .syncStatus()
      .then((status) => {
        if (active) setAccount(status);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await api.vaultUnlock(password);
      setPassword("");
      onUnlocked();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await api.accountLogout();
    } catch (err) {
      setError(toMessage(err));
      setConfirmingSignOut(false);
    } finally {
      setSigningOut(false);
    }
  }

  const configured = account?.configured ?? false;

  if (recovering) {
    return (
      <RecoveryFlow
        initialEmail={account?.email ?? undefined}
        onUnlocked={onUnlocked}
        onLocked={() => setRecovering(false)}
        onCancel={() => setRecovering(false)}
      />
    );
  }

  const sub =
    configured && account?.email
      ? `${account.email}${account.server_url ? ` on ${serverHost(account.server_url)}` : ""}`
      : "Your passwords, SSH keys, hosts and notes are decrypted on this device.";

  return (
    <>
      <AuthLayout
        title="Unlock your vault"
        sub={sub}
        after={
          <div className="auth-after">
            <Button variant="link-danger" onClick={() => setConfirmingSignOut(true)}>
              {configured ? "Sign out and remove this device’s copy…" : "Remove this vault from this device…"}
            </Button>
          </div>
        }
      >
        {lockReason === "idle" && (
          <p className="notice auth-reason" role="status">
            <Icon name="lock" />
            {autoLockSecs
              ? `Locked after ${formatDuration(autoLockSecs)} idle. Any open SSH sessions were ended.`
              : "Locked after a period of inactivity. Any open SSH sessions were ended."}
          </p>
        )}

        {(lockReason === "background" || lockReason === "screen_off") && (
          <p className="notice auth-reason" role="status">
            <Icon name="lock" />
            {lockReason === "screen_off"
              ? "Locked when the screen turned off."
              : "Locked because MyVault was out of sight."}
          </p>
        )}

        <BiometricUnlock onUnlocked={onUnlocked} />

        <form className="auth-form" onSubmit={submit}>
          <PasswordField
            id="master-password"
            label="Master password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            placeholder="Enter master password"
            autoFocus
            large
            labelAction={<RecoveryKeyLink onClick={() => setRecovering(true)} />}
          />
          {error && (
            <ErrorText>
              {error}
            </ErrorText>
          )}
          <Button variant="primary" size="large" className="auth-wide" type="submit" disabled={!canSubmit}>
            <Icon name="unlock" />
            {busy ? "Unlocking…" : "Unlock"}
          </Button>
        </form>
      </AuthLayout>

      {confirmingSignOut && (
        <SignOutConfirm
          status={account}
          busy={signingOut}
          onConfirm={() => void signOut()}
          onCancel={() => setConfirmingSignOut(false)}
        />
      )}
    </>
  );
}

