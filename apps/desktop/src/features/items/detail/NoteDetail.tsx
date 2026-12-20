import { Button } from "../../../components/Button";
import { Icon } from "../../../components/Icon";
import type { NoteItem } from "../../../lib/ipc";
import { FieldCard } from "../../../components/ItemParts";
import type { CopyControls } from "./copy";

type Props = { item: NoteItem; copy: CopyControls };

export function NoteDetail({ item, copy }: Props) {
  return (
    <FieldCard>
      <div className="cell-stack">
        <div className="cell-head">
          <span className="cell-label">Encrypted note</span>
          {item.content && (
            <Button variant="link" onClick={() => copy.copy("content")} aria-label="Copy note">
              <Icon name={copy.active === "content" ? "check" : "copy"} size={16} />
              Copy
            </Button>
          )}
        </div>
        <pre className="note-content">{item.content}</pre>
      </div>
    </FieldCard>
  );
}
