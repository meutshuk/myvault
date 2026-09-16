import { useState } from "react";

import type { HostKeyPromptState } from "../terminal/useSessions";

type Props = {
  state: HostKeyPromptState;
  onRespond: (accept: boolean, remember: boolean) => void;
  onDismiss: () => void;
};

export function HostKeyDialog({ state, onRespond, onDismiss }: Props) {
  const [remember, setRemember] = useState(state.kind === "unknown");
  const { prompt } = state;
  const target = `${prompt.host}:${prompt.port}`;

  return (
    <div className="modal-backdrop">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={state.kind === "mismatch" ? "Host key changed" : "New host key"}
      >
        {state.kind === "mismatch" ? (
          <>
            <h2 className="detail-title">Host key changed</h2>
            <p className="modal-warning">
              The key presented by {target} does not match the one you trusted. This can mean the
              server was rebuilt, or that the connection is being intercepted. MyVault blocked the
              connection.
            </p>
            <dl className="fingerprint">
              <dt>Key type</dt>
              <dd className="mono">{prompt.key_type}</dd>
              <dt>Fingerprint</dt>
              <dd className="mono">{prompt.fingerprint}</dd>
            </dl>
            <p className="hint">
              If the server was rebuilt, remove the trusted key from the host item, then connect
              again to review the new key.
            </p>
            <div className="modal-actions">
              <button type="button" className="btn btn-primary" onClick={onDismiss}>
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 className="detail-title">New host key</h2>
            <p className="muted">
              First connection to {target}. Check the fingerprint before trusting it.
            </p>
            <dl className="fingerprint">
              <dt>Key type</dt>
              <dd className="mono">{prompt.key_type}</dd>
              <dt>Fingerprint</dt>
              <dd className="mono">{prompt.fingerprint}</dd>
            </dl>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              Remember this host key
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onRespond(true, remember)}
              >
                Trust and connect
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => onRespond(false, false)}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
