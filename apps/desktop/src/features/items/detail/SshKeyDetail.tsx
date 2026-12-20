import { useEffect, useState } from "react";

import { FingerprintArt } from "../../../components/FingerprintArt";
import { publicKeyFingerprint } from "../../../lib/fingerprint";
import { api, type ItemIndexEntry, type SshHostItem, type SshKeyItem } from "../../../lib/ipc";
import { FieldCard, ValueRow } from "../../../components/ItemParts";
import type { CopyControls } from "./copy";
import { LinkedItem, NoteBlock } from "./parts";

/** SSH hosts whose saved sign-in uses the given key. */
function useHostsUsingKey(keyId: string, items: ItemIndexEntry[]) {
  const [hosts, setHosts] = useState<string[] | null>(null);
  useEffect(() => {
    let active = true;
    const candidates = items.filter((item) => item.item_type === "ssh_host");
    Promise.all(
      candidates.map((host) =>
        api
          .itemGet(host.id)
          .then((payload) => (payload as SshHostItem).auth)
          .then((auth) => (auth?.method === "key" && auth.key_item_id === keyId ? host.id : null))
          .catch(() => null),
      ),
    ).then((ids) => {
      if (active) setHosts(ids.filter((value): value is string => value !== null));
    });
    return () => {
      active = false;
    };
  }, [keyId, items]);
  return hosts;
}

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
  id: string;
  item: SshKeyItem;
  items: ItemIndexEntry[];
  copy: CopyControls;
  onSelect?: (id: string) => void;
};

export function SshKeyDetail({ id, item, items, copy, onSelect }: Props) {
  const hostsUsingKey = useHostsUsingKey(id, items);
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
        <ValueRow label="Public key" mono alignTop actions={copy.button("public_key", "public key")}>
          <span className="public-key">{item.public_key}</span>
        </ValueRow>
        <ValueRow label="Private key">
          <span className="muted">Kept encrypted in the vault. It never leaves this app.</span>
        </ValueRow>
        <ValueRow label="Key passphrase">{item.passphrase ? "Set" : "None"}</ValueRow>
        <ValueRow label="Used by">
          {hostsUsingKey === null ? (
            <span className="muted">Checking…</span>
          ) : hostsUsingKey.length === 0 ? (
            <span className="muted">No saved SSH hosts sign in with this key</span>
          ) : (
            <span className="link-list">
              {hostsUsingKey.map((hostId) => (
                <LinkedItem key={hostId} id={hostId} items={items} onSelect={onSelect} />
              ))}
            </span>
          )}
        </ValueRow>
      </FieldCard>
      {item.notes && <NoteBlock text={item.notes} />}
      {fingerprint && <KeyPicture fingerprint={fingerprint} />}
    </>
  );
}
