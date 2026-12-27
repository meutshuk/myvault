import type { ReactNode } from "react";

import { Icon } from "../../../components/Icon";
import { FieldCard, ValueRow } from "../../../components/ItemParts";
import type { HostRef, ItemIndexEntry, ItemType } from "../../../lib/ipc";
import { KINDS } from "../../../lib/kinds";

/** Shows digits and symbols in their own colours so similar characters are easy to tell apart. */
export function ColouredSecret({ value }: { value: string }) {
  return (
    <>
      {Array.from(value).map((char, index) => {
        const kind = /[0-9]/.test(char) ? "char-digit" : /[A-Za-z]/.test(char) ? undefined : "char-symbol";
        return (
          <span key={index} className={kind}>
            {char}
          </span>
        );
      })}
    </>
  );
}

/** Another item in the vault, as a link that opens it. */
export function LinkedItem({
  id,
  items,
  onSelect,
}: {
  id: string;
  items: ItemIndexEntry[];
  onSelect?: (id: string) => void;
}) {
  const entry = items.find((item) => item.id === id);
  if (!entry) return <span className="muted">An item that is in the trash or was deleted</span>;
  return <ItemLink id={id} name={entry.name} type={entry.item_type} onSelect={onSelect} />;
}

type ItemLinkProps = { id: string; name: string; type: ItemType; onSelect?: (id: string) => void };

function ItemLink({ id, name, type, onSelect }: ItemLinkProps) {
  if (!onSelect) return <span>{name}</span>;
  return (
    <button type="button" className="link-item" onClick={() => onSelect(id)}>
      <Icon name={KINDS[type].icon} size={16} />
      <span>{name}</span>
    </button>
  );
}

/** The SSH hosts that sign in with a key or login. */
export function LinkedHosts({ hosts, onSelect }: { hosts: HostRef[]; onSelect?: (id: string) => void }) {
  return (
    <span className="link-list">
      {hosts.map((host) => (
        <ItemLink key={host.id} id={host.id} name={host.name} type="ssh_host" onSelect={onSelect} />
      ))}
    </span>
  );
}

export function NoteBlock({ text, copy }: { text: string; copy: ReactNode }) {
  return (
    <FieldCard>
      <ValueRow label="Note" alignTop actions={copy}>
        <span className="prose">{text}</span>
      </ValueRow>
    </FieldCard>
  );
}
