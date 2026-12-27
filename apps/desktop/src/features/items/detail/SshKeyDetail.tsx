import { useEffect, useState } from "react";

import { FingerprintArt } from "../../../components/FingerprintArt";
import { publicKeyFingerprint } from "../../../lib/fingerprint";
import type { HostRef, SshKeyItem } from "../../../lib/ipc";
import { FieldCard, ValueRow } from "../../../components/ItemParts";
import type { CopyButtonFor } from "./copy";
import { LinkedHosts, NoteBlock } from "./parts";

function useFingerprint(publicKey: string | null) {
  const [fingerprint, setFingerprint] = useState<{ key: string; value: string | null } | null>(null);
  useEffect(() => {
    if (!publicKey) return;
    let active = true;
    publicKeyFingerprint(publicKey)
      .then((value) => {
        if (active) setFingerprint({ key: publicKey, value });
      })
      .catch(() => {
        if (active) setFingerprint({ key: publicKey, value: null });
      });
    return () => {
      active = false;
    };
  }, [publicKey]);
  return fingerprint && fingerprint.key === publicKey ? fingerprint.value : null;
}

function KeyPicture({ fingerprint }: { fingerprint: string }) {
  return (
    <section className="card key-card" aria-label="Key fingerprint picture">
      <FingerprintArt fingerprint={fingerprint} label={`Picture of the key fingerprint ${fingerprint}`} />
      <div className="key-card-text">
        <h2 className="card-title">Fingerprint picture</h2>
        <p className="hint">
          To check a copy of this key elsewhere, run <code>ssh-keygen -lvf</code> on its public key file and compare
          the picture.
        </p>
      </div>
    </section>
  );
}

type Props = {
  item: SshKeyItem;
  copy: CopyButtonFor;
  /** SSH hosts that sign in with this key, or null while they are looked up. */
  usedBy: HostRef[] | null;
  onSelect?: (id: string) => void;
};

export function SshKeyDetail({ item, copy, usedBy, onSelect }: Props) {
  const fingerprint = useFingerprint(item.public_key ? item.public_key : null);
  return (
    <>
      <FieldCard>
        <ValueRow label="Algorithm and fingerprint" mono>
          <span>{item.key_type || "Unknown"}</span>
          {fingerprint && (
            <>
              <span className="value-sep" aria-hidden="true">
                {" • "}
              </span>
              <span>{fingerprint}</span>
            </>
          )}
        </ValueRow>
        <ValueRow label="Public key" mono alignTop actions={copy("public_key")}>
          <span className="public-key">{item.public_key}</span>
        </ValueRow>
        <ValueRow label="Private key">
          <span className="muted">Kept encrypted in the vault. It never leaves this app.</span>
        </ValueRow>
        <ValueRow label="Key passphrase">{item.passphrase ? "Set" : "None"}</ValueRow>
        <ValueRow label="Used by">
          {usedBy === null ? (
            <span className="muted">Checking…</span>
          ) : usedBy.length === 0 ? (
            <span className="muted">No saved SSH hosts sign in with this key</span>
          ) : (
            <LinkedHosts hosts={usedBy} onSelect={onSelect} />
          )}
        </ValueRow>
      </FieldCard>
      {item.notes && <NoteBlock text={item.notes} copy={copy("notes")} />}
      {fingerprint && <KeyPicture fingerprint={fingerprint} />}
    </>
  );
}
