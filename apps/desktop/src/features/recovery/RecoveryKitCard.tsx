import { useCallback, useEffect, useState, type FormEvent } from "react";

import { Icon } from "../../components/Icon";
import { PasswordField } from "../../components/PasswordField";
import { api, toMessage, type RecoveryStatus } from "../../lib/ipc";
import { explainCreate } from "./explain";
import { RecoveryKitStep } from "./RecoveryKitStep";
import "./recovery.css";

type Phase =
  | { name: "loading" }
  | { name: "unavailable"; message: string; offline: boolean }
  | { name: "ready"; status: RecoveryStatus }
  | { name: "password"; status: RecoveryStatus }
  | { name: "kit"; status: RecoveryStatus; key: string };

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

async function fetchPhase(): Promise<Phase> {
  try {
    return { name: "ready", status: await api.recoveryStatus() };
  } catch (err) {
    const message = toMessage(err);
    return {
      name: "unavailable",
      message,
      offline: message === "could not reach the sync server",
    };
  }
}

/** Settings → Security: whether there is a recovery kit, and making or replacing it. */
export function RecoveryKitCard() {
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setPhase({ name: "loading" });
    void fetchPhase().then(setPhase);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchPhase().then((next) => {
      if (active) setPhase(next);
    });
    return () => {
      active = false;
    };
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (phase.name !== "password" || !password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const key = await api.recoveryKeyCreate(password);
      setPassword("");
      setPhase({ name: "kit", status: phase.status, key });
    } catch (err) {
      setError(explainCreate(err));
    } finally {
      setBusy(false);
    }
  }

  function startOver(status: RecoveryStatus) {
    setPassword("");
    setError(null);
    setPhase({ name: "ready", status });
  }

  function cancel(status: RecoveryStatus) {
    // The key was never made the account's, so there is nothing to undo on the server.
    void api.recoveryKeyDiscard().catch(() => {});
    startOver(status);
  }

  return (
    <section className="settings-subsection" aria-labelledby="recovery-kit-title">
      <h3 id="recovery-kit-title" className="settings-subsection-title">
        Recovery kit
      </h3>

      {phase.name === "loading" && <p className="settings-help">Checking your recovery kit…</p>}

      {phase.name === "unavailable" && (
        <div className="kit-status">
          <div className="kit-status-text">
            <span className="kit-status-title">Couldn’t check your recovery kit</span>
            <span className="settings-help">
              {phase.offline
                ? "Check your connection and try again."
                : "A recovery kit belongs to a MyVault account. Sign in to one under Account and devices."}
            </span>
          </div>
          {phase.offline && (
            <button type="button" className="btn btn-small" onClick={load}>
              Try again
            </button>
          )}
        </div>
      )}

      {phase.name === "ready" && (
        <>
          <p className="settings-help">
            The last resort if you forget your master password. MyVault can’t read your vault, so
            without a kit a forgotten password can’t be undone.
          </p>
          <div className={`kit-status${phase.status.configured ? "" : " is-missing"}`}>
            <div className="kit-status-text">
              {phase.status.configured ? (
                <>
                  <span className="kit-status-title">Recovery kit created</span>
                  <span className="settings-help">
                    {phase.status.created_at ? formatDate(phase.status.created_at) : "Saved"}
                  </span>
                </>
              ) : (
                <>
                  <span className="kit-status-title">
                    <Icon name="alert" size={16} /> No recovery kit
                  </span>
                  <span>If you forget your master password, your vault can’t be recovered.</span>
                </>
              )}
            </div>
            <button
              type="button"
              className={`btn ${phase.status.configured ? "btn-tonal" : "btn-primary"}`}
              onClick={() => setPhase({ name: "password", status: phase.status })}
            >
              {phase.status.configured ? "Replace recovery kit" : "Create recovery kit"}
            </button>
          </div>
        </>
      )}

      {phase.name === "password" && (
        <form className="kit-step" onSubmit={create}>
          <p className="settings-help">
            {phase.status.configured
              ? "A new kit replaces your current one, which stops working once you finish."
              : "You’ll get a key to save. It only counts once you’ve saved the kit."}{" "}
            Enter your master password to continue.
          </p>
          <PasswordField
            id="kit-master-password"
            label="Master password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            autoFocus
          />
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={!password || busy}>
              {busy ? "Checking…" : "Continue"}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => startOver(phase.status)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {phase.name === "kit" && (
        <RecoveryKitStep
          recoveryKey={phase.key}
          replacing={phase.status.configured}
          continueLabel="Finish"
          onDone={load}
          onLost={load}
          onCancel={() => cancel(phase.status)}
        />
      )}
    </section>
  );
}
