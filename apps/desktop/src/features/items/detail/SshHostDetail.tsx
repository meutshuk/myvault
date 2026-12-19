import { Button } from "../../../components/Button";
import { FingerprintArt } from "../../../components/FingerprintArt";
import { Icon } from "../../../components/Icon";
import { Tag } from "../../../components/Tag";
import { formatDate } from "../../../lib/format";
import type { ItemIndexEntry, SshHostItem } from "../../../lib/ipc";
import { FieldCard, ValueRow } from "../../../components/ItemParts";
import type { CopyControls } from "./copy";
import { LinkedItem, NoteBlock } from "./parts";

function HostKeyCard({ host }: { host: SshHostItem }) {
  if (host.host_keys.length === 0) {
    return (
      <section className="card key-card is-pending" aria-label="Host key">
        <span className="key-card-icon" aria-hidden="true">
          <Icon name="shieldCheck" size={22} />
        </span>
        <div className="key-card-text">
          <h2 className="card-title">Host key not checked yet</h2>
          <p className="hint">
            The first time you connect, MyVault shows the host’s key so you can compare it before trusting it.
          </p>
        </div>
      </section>
    );
  }
  return (
    <>
      {host.host_keys.map((key) => (
        <section key={key.fingerprint} className="card key-card is-trusted" aria-label="Trusted host key">
          <FingerprintArt
            fingerprint={key.fingerprint}
            tone="trust"
            label={`Picture of the trusted host key ${key.fingerprint}`}
          />
          <div className="key-card-text">
            <h2 className="card-title trust-title">
              <Icon name="shieldCheck" />
              Trusted host key
            </h2>
            <p className="mono key-card-fp">
              {key.key_type} {key.fingerprint}
            </p>
            <p className="hint">
              Trusted since {formatDate(key.added_at)}. If the host ever presents a different key, the connection is
              blocked.
            </p>
          </div>
        </section>
      ))}
    </>
  );
}

type Props = {
  id: string;
  item: SshHostItem;
  items: ItemIndexEntry[];
  copy: CopyControls;
  onConnect?: (id: string) => void;
  onSelect?: (id: string) => void;
};

export function SshHostDetail({ id, item, items, copy, onConnect, onSelect }: Props) {
  return (
    <>
      <section className="card connect-card" aria-label="Connect command">
        <div className="value-main">
          <span className="cell-label">Connect command</span>
          <code className="connect-command">
            ssh {item.username}@{item.hostname}
            {item.port === 22 ? "" : ` -p ${item.port}`}
          </code>
        </div>
        <div className="connect-actions">
          {copy.button("connect_command", "connect command")}
          {onConnect && (
            <Button variant="primary" size="small" onClick={() => onConnect(id)}>
              <Icon name="terminal" size={16} />
              Connect
            </Button>
          )}
        </div>
      </section>

      <FieldCard>
        <div className="value-grid">
          <ValueRow label="Host / IP" mono>
            {item.hostname}
          </ValueRow>
          <ValueRow label="Port" mono>
            {item.port}
          </ValueRow>
        </div>
        <ValueRow label="Username" mono actions={copy.button("username", "username")}>
          {item.username}
        </ValueRow>
        <ValueRow label={item.auth.method === "key" ? "Identity key" : "Password from login"}>
          <span className="identity">
            <LinkedItem
              id={item.auth.method === "key" ? item.auth.key_item_id : item.auth.login_item_id}
              items={items}
              onSelect={onSelect}
            />
            <Tag tone="trust">Stored in vault</Tag>
          </span>
        </ValueRow>
      </FieldCard>

      {item.notes && <NoteBlock text={item.notes} />}
      <HostKeyCard host={item} />
    </>
  );
}
