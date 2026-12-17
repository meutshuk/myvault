import { useState } from "react";

import { Icon } from "../../components/Icon";
import { api } from "../../lib/ipc";
import { explainActivation, explainSave, type ActivationProblem } from "./explain";
import "./recovery.css";

type Props = {
  /** The formatted key, `MV1-XXXX-...`. The parent drops it when this screen is done with. */
  recoveryKey: string;
  /** Called once the key is the account's recovery key and the person chose to go on. */
  onDone: () => void;
  /**
   * Called when the key was discarded before it could be activated, because the vault locked
   * or the key waited too long. It cannot be recovered; the parent decides where to go.
   */
  onLost: (reason: "locked" | "expired") => void;
  /** Backing out. Absent where the step cannot be skipped, as when creating an account. */
  onCancel?: () => void;
  /** Warns that the account's current key stops working. */
  replacing?: boolean;
  /** What Continue says, for where it leads. */
  continueLabel?: string;
  /**
   * Whether the kit the person had before still works if this key is lost. After a reset it
   * does not: the old key was used up and the server already holds this one.
   */
  previousKitStillWorks?: boolean;
};

/**
 * Shows a new recovery key once and makes the person save the kit before it counts.
 *
 * Continue stays off until the kit has been written to a file and the person has said it is
 * somewhere safe. Only then is the key sent to the server, so stopping halfway never leaves an
 * account with a key nobody saved.
 */
export function RecoveryKitStep({
  recoveryKey,
  onDone,
  onLost,
  onCancel,
  replacing = false,
  continueLabel = "Continue",
  previousKitStillWorks = true,
}: Props) {
  const [saved, setSaved] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"save" | "activate" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState<ActivationProblem | null>(null);

  async function save() {
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      // False means the dialog was closed, which is not a failure and does not count as saved.
      if (await api.recoveryKitSave()) setSaved(true);
    } catch (err) {
      setError(explainSave(err));
    } finally {
      setBusy(null);
    }
  }

  async function proceed() {
    if (busy || !saved || !confirmed) return;
    setBusy("activate");
    setError(null);
    try {
      await api.recoveryKeyActivate();
      onDone();
    } catch (err) {
      const problem = explainActivation(err);
      if (problem.kind === "retry") setError(problem.message);
      else setLost(problem);
    } finally {
      setBusy(null);
    }
  }

  if (lost && lost.kind !== "retry") {
    const reason = lost.kind;
    return (
      <div className="kit-step">
        <div className="notice notice-warn" role="alert">
          <Icon name="alert" />
          <p>
            {lost.message}{" "}
            {previousKitStillWorks
              ? "Your old recovery kit, if you had one, still works. You can make a new kit in Settings once your vault is open."
              : "Your old recovery kit no longer works, so make a new one in Settings as soon as your vault is open."}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => onLost(reason)}>
          {reason === "locked" ? "Unlock vault" : "Continue"}
        </button>
      </div>
    );
  }

  return (
    <div className="kit-step">
      <div className="kit-key-box">
        <span className="kit-key-label" id="kit-key-label">
          Your recovery key
        </span>
        <code className="kit-key" aria-labelledby="kit-key-label">
          {recoveryKey}
        </code>
      </div>

      <div className="notice notice-warn">
        <Icon name="alert" />
        <p>
          <strong>This is the only time it is shown.</strong> If you forget your master password,
          this key is the last way back in. Anyone who has it and your email can reset your master
          password, so keep it offline, like a spare house key.
          {replacing && " When you continue, your current recovery kit stops working."}
        </p>
      </div>

      <div className="kit-save">
        <button
          type="button"
          className="btn btn-tonal"
          onClick={() => void save()}
          disabled={busy !== null}
        >
          {busy === "save" ? "Saving…" : saved ? "Save another copy" : "Download recovery kit (PDF)"}
        </button>
        {saved && (
          <p className="success-text kit-saved" role="status">
            <Icon name="checkCircle" size={16} />
            Recovery kit saved. Print it or keep it somewhere safe, offline.
          </p>
        )}
      </div>

      <label className="checkbox">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        <span>I’ve saved my recovery kit somewhere safe</span>
      </label>

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      <div className="form-actions">
        {onCancel && (
          <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy !== null}>
            Cancel
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void proceed()}
          disabled={!saved || !confirmed || busy !== null}
        >
          {busy === "activate" ? "Saving…" : continueLabel}
        </button>
      </div>
    </div>
  );
}
