import { FieldCard, ValueRow } from "../../../components/ItemParts";
import type { NoteItem } from "../../../lib/ipc";
import type { CopyButtonFor } from "./copy";

type Props = { item: NoteItem; copy: CopyButtonFor };

export function NoteDetail({ item, copy }: Props) {
  return (
    <FieldCard>
      <ValueRow label="Note" alignTop actions={item.content ? copy("content") : undefined}>
        {item.content ? <pre className="note-content">{item.content}</pre> : <span className="muted">Empty</span>}
      </ValueRow>
    </FieldCard>
  );
}
