import { Icon } from "../../../components/Icon";
import type { ItemIndexEntry } from "../../../lib/ipc";
import { FieldCard, ValueRow } from "../../../components/ItemParts";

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
  if (!entry) return <span className="muted">An item that no longer exists</span>;
  if (!onSelect) return <span>{entry.name}</span>;
  const icon = entry.item_type === "ssh_key" ? "key" : entry.item_type === "ssh_host" ? "terminal" : "login";
  return (
    <button type="button" className="link-item" onClick={() => onSelect(entry.id)}>
      <Icon name={icon} size={16} />
      <span>{entry.name}</span>
    </button>
  );
}

export function NoteBlock({ text }: { text: string }) {
  return (
    <FieldCard>
      <ValueRow label="Note">
        <span className="prose">{text}</span>
      </ValueRow>
    </FieldCard>
  );
}
