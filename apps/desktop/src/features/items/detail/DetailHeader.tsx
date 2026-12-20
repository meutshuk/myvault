import { Button, IconButton } from "../../../components/Button";
import { Icon } from "../../../components/Icon";
import { ItemGlyph } from "../../../components/ItemGlyph";
import { Tag } from "../../../components/Tag";
import type { ItemPayload } from "../../../lib/ipc";
import { FavoriteButton } from "../../../components/ItemParts";

type Props = {
  item: ItemPayload;
  /** The item's kind in words, such as "Secure note". */
  kind: string;
  folderName: string | null;
  onToggleFavorite: () => void;
  /** Left out to hide the Edit button. */
  onEdit?: () => void;
  onDelete: () => void;
};

/** The glyph, kind, folder and title of an item, with its favourite, edit and delete actions. */
export function DetailHeader({ item, kind, folderName, onToggleFavorite, onEdit, onDelete }: Props) {
  return (
    <header className="detail-head">
      <div className="detail-identity">
        <ItemGlyph type={item.type} size="large" icon={item.icon} />
        <div className="detail-heading">
          <div className="detail-meta">
            <span className="detail-kind">{kind}</span>
            {folderName && (
              <Tag icon="folder" className="detail-folder" title={`Folder: ${folderName}`}>
                <span className="detail-folder-name">{folderName}</span>
              </Tag>
            )}
          </div>
          <h1 className="detail-title">{item.name}</h1>
        </div>
      </div>
      <div className="detail-actions">
        <FavoriteButton favorite={item.favorite ?? false} onToggle={onToggleFavorite} />
        {onEdit && (
          <Button size="small" onClick={onEdit}>
            <Icon name="edit" size={16} />
            Edit
          </Button>
        )}
        <IconButton
          icon="trash"
          label={`Delete ${kind.toLowerCase()}…`}
          bordered
          tone="danger"
          title={`Delete ${kind.toLowerCase()}`}
          onClick={onDelete}
        />
      </div>
    </header>
  );
}
