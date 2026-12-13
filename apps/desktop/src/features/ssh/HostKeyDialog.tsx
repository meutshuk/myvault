import { useEffect, useRef, useState } from "react";

import { Dialog } from "../../components/Dialog";
import { FingerprintArt } from "../../components/FingerprintArt";
import { Icon } from "../../components/Icon";
import { formatDate } from "../../lib/format";
import { api, type SshHostKey } from "../../lib/ipc";
import type { HostKeyPromptState } from "../terminal/useSessions";
import "./hostkey.css";

type Props = {
  state: HostKeyPromptState;
  /** The saved server this connection belongs to, when known. */
  hostId?: string;
  hostName?: string;
  onRespond: (accept: boolean, remember: boolean) => void;
  onDismiss: () => void;
  onShowHost?: () => void;
};

/** Where the server keeps the public half of its host key, for the comparison hint. */
function hostKeyFile(keyType: string): string | null {
  if (keyType === "ssh-ed25519") return "/etc/ssh/ssh_host_ed25519_key.pub";
  if (keyType.startsWith("ecdsa-")) return "/etc/ssh/ssh_host_ecdsa_key.pub";
  if (keyType === "ssh-rsa" || keyType.startsWith("rsa-")) return "/etc/ssh/ssh_host_rsa_key.pub";
  return null;
}

function useTrustedKeys(hostId: string | undefined, enabled: boolean) {
  const [keys, setKeys] = useState<SshHostKey[] | null>(null);
  useEffect(() => {
    if (!enabled || !hostId) return;
    let active = true;
    api
      .itemGet(hostId)
      .then((payload) => {
        if (active && payload.type === "ssh_host") setKeys(payload.host_keys);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [hostId, enabled]);
  return keys;
}

function KeyPanel({
  title,
  keyType,
  fingerprint,
  tone,
  note,
}: {
  title: string;
  keyType: string;
  fingerprint: string;
  tone: "trust" | "danger" | "neutral";
  note?: string;
}) {
  return (
    <figure className={`hostkey-panel is-${tone}`}>
      <figcaption className="hostkey-panel-title">{title}</figcaption>
      <FingerprintArt fingerprint={fingerprint} tone={tone} cell={8} label={`Picture of ${title.toLowerCase()}`} />
      <p className="hostkey-fp mono">
        {keyType}
        <br />
        {fingerprint}
      </p>
      {note && <p className="hint">{note}</p>}
    </figure>
  );
}

export function HostKeyDialog({ state, hostId, hostName, onRespond, onDismiss, onShowHost }: Props) {
  const [remember, setRemember] = useState(state.kind === "unknown");
  const keepBlocked = useRef<HTMLButtonElement>(null);
  const { prompt } = state;
  // The Rust core already sends the host as "hostname:port".
  const target = prompt.host;
  const label = hostName ?? target;
  const trusted = useTrustedKeys(hostId, state.kind === "mismatch");

  if (state.kind === "mismatch") {
    return (
      <Dialog
        role="alertdialog"
        tone="danger"
        labelledBy="hostkey-title"
        describedBy="hostkey-summary"
        onEscape={onDismiss}
        initialFocus={keepBlocked}
        className="hostkey-dialog is-wide"
      >
        <h2 id="hostkey-title" className="dialog-title">
          <Icon name="shieldX" size={20} />
          Connection blocked: the server’s key changed
        </h2>
        <p id="hostkey-summary" className="dialog-text">
          {label} presented a different host key from the one you trusted. MyVault didn’t connect and sent nothing to
          the server.
        </p>

        <div className="hostkey-compare">
          {trusted && trusted.length > 0 ? (
            trusted.map((key) => (
              <KeyPanel
                key={key.fingerprint}
                title="Trusted key"
                keyType={key.key_type}
                fingerprint={key.fingerprint}
                tone="trust"
                note={`Trusted since ${formatDate(key.added_at)}`}
              />
            ))
          ) : (
            <div className="hostkey-panel is-trust">
              <p className="hostkey-panel-title">Trusted key</p>
              <p className="hint">{trusted === null && hostId ? "Loading…" : "Saved with the server."}</p>
            </div>
          )}
          <KeyPanel
            title="Key presented now"
            keyType={prompt.key_type}
            fingerprint={prompt.fingerprint}
            tone="danger"
          />
        </div>

        <div className="hostkey-causes">
          <p className="card-title">Two likely causes</p>
          <ul>
            <li>
              The server was rebuilt or its SSH keys were regenerated. Ask whoever runs it to confirm the new
              fingerprint.
            </li>
            <li>Someone is intercepting the connection. Don’t connect until you know which it is.</li>
          </ul>
          <p className="hint">
            Once you’ve confirmed the change, open the server, choose Edit and forget the old key. You’ll be asked to
            check the new key on the next connect.
          </p>
        </div>

        <div className="dialog-actions">
          <button ref={keepBlocked} type="button" className="btn btn-primary" onClick={onDismiss}>
            Keep it blocked
          </button>
          {onShowHost && (
            <button type="button" className="btn" onClick={onShowHost}>
              Show server
            </button>
          )}
        </div>
      </Dialog>
    );
  }

  const keyFile = hostKeyFile(prompt.key_type);
  return (
    <Dialog
      labelledBy="hostkey-title"
      describedBy="hostkey-summary"
      onEscape={() => onRespond(false, false)}
      className="hostkey-dialog"
    >
      <h2 id="hostkey-title" className="dialog-title">
        <Icon name="shieldCheck" size={20} />
        Check this server’s key before connecting
      </h2>
      <p id="hostkey-summary" className="dialog-text">
        This is the first connection to {hostName ? `${hostName} at ${target}` : target}. Make sure the key below is
        the one the server really has.
      </p>

      <div className="hostkey-single">
        <FingerprintArt fingerprint={prompt.fingerprint} cell={8} label="Picture of the presented host key" />
        <div className="hostkey-single-text">
          <p className="hostkey-fp mono">
            {prompt.key_type}
            <br />
            {prompt.fingerprint}
          </p>
          <p className="hint">
            {keyFile ? (
              <>
                On the server, <code>ssh-keygen -lf {keyFile}</code> prints its fingerprint. The two should match
                exactly.
              </>
            ) : (
              "Compare it with the fingerprint the server’s administrator gives you. The two should match exactly."
            )}
          </p>
        </div>
      </div>

      <label className="checkbox">
        <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
        <span>Remember this host key{hostName ? ` for ${hostName}` : ""}</span>
      </label>

      <div className="dialog-actions">
        <button type="button" className="btn btn-primary" onClick={() => onRespond(true, remember)}>
          Trust and connect
        </button>
        <button type="button" className="btn" onClick={() => onRespond(false, false)}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
