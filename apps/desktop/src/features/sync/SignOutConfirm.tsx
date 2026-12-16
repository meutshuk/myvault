import { useRef } from "react";

import { Dialog } from "../../components/Dialog";
import { Icon } from "../../components/Icon";
import type { SyncStatus } from "../../lib/ipc";

type Props = {
  status: SyncStatus | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Signing out deletes this device's copy of the vault, including changes that
 * have not synced yet, so it always asks first and says what will be lost.
 */
export function SignOutConfirm({ status, busy, onConfirm, onCancel }: Props) {
  const cancel = useRef<HTMLButtonElement>(null);
  const configured = status?.configured ?? false;
  const pending = status?.pending_changes ?? 0;
  const uploads = status?.pending_uploads ?? 0;

  return (
    <Dialog
      role="alertdialog"
      tone="danger"
      labelledBy="signout-title"
      describedBy="signout-text"
      onEscape={onCancel}
      initialFocus={cancel}
    >
      <h2 id="signout-title" className="dialog-title">
        <Icon name="alert" size={20} />
        {configured ? `Sign out of ${status?.email} on this device?` : "Remove this vault from this device?"}
      </h2>
      <p id="signout-text" className="dialog-text">
        {configured
          ? "This removes the vault from this computer. Your items stay in your account and come back when you sign in again."
          : "This vault isn’t synced to an account, so every item in it is deleted for good."}
      </p>
      {configured && pending + uploads > 0 && (
        <div className="notice notice-danger" role="alert">
          <Icon name="alert" />
          <p>
            {pending > 0 &&
              (pending === 1
                ? "1 change made on this device hasn’t synced yet and will be lost. "
                : `${pending} changes made on this device haven’t synced yet and will be lost. `)}
            {uploads > 0 &&
              (uploads === 1
                ? "1 file saved on this device hasn’t uploaded yet and will be lost. "
                : `${uploads} files saved on this device haven’t uploaded yet and will be lost. `)}
            To keep {pending + uploads === 1 ? "it" : "them"}, unlock and sync before signing out.
          </p>
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn btn-danger-solid" disabled={busy} onClick={onConfirm}>
          {busy ? "Removing…" : configured ? "Sign out and remove" : "Delete this vault"}
        </button>
        <button ref={cancel} type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
