import { Button, IconButton } from "../../../components/Button";
import { Icon } from "../../../components/Icon";
import { ItemGlyph } from "../../../components/ItemGlyph";
import { Menu } from "../../../components/Menu";
import { Tag } from "../../../components/Tag";
import type { ItemPayload } from "../../../lib/ipc";
import { KINDS } from "../../../lib/kinds";

type Props = {
  item: ItemPayload;
  folderName: string | null;
  onToggleFavorite: () => void;
  onEdit: () => void;
  /** Left out for what cannot be connected to. */
  onConnect?: () => void;
  onTrash: () => void;
  /** On a phone the item has the screen to itself: its actions move to a bar with Back. */
  onBack?: () => void;
};

/** What an item is, what it is called, and what can be done with it. */
export function DetailHeader({ item, folderName, onToggleFavorite, onEdit, onConnect, onTrash, onBack }: Props) {
  const favorite = item.favorite ?? false;
  const connect = onConnect && (
    <Button variant="primary" size={onBack ? "default" : "small"} onClick={onConnect}>
      <Icon name="terminal" size={onBack ? 18 : 16} />
      Connect
    </Button>
  );
  const actions = (
    <div className="detail-actions">
      <IconButton
        icon={favorite ? "starFill" : "star"}
        label={favorite ? "Remove from favorites" : "Add to favorites"}
        tone={favorite ? "favorite" : "default"}
        iconSize={20}
        aria-pressed={favorite}
        onClick={onToggleFavorite}
      />
      <Button variant={onBack ? "quiet" : "default"} size="small" onClick={onEdit}>
        <Icon name="edit" size={16} />
        Edit
      </Button>
      {!onBack && connect}
      <Menu
        className="icon-btn"
        label="More actions"
        options={[{ key: "trash", label: "Move to trash", icon: "trash", danger: true, onSelect: onTrash }]}
      >
        <Icon name="more" size={22} />
      </Menu>
    </div>
  );
  return (
    <>
      {onBack && (
        <div className="screen-bar">
          <IconButton icon="back" label="Back" iconSize={24} onClick={onBack} />
          {actions}
        </div>
      )}
      <header className="detail-head">
        <div className="detail-identity">
          <ItemGlyph type={item.type} size="large" icon={item.icon} />
          <div className="detail-heading">
            <div className="detail-meta">
              <span className="detail-kind">{KINDS[item.type].one}</span>
              {folderName && (
                <Tag icon="folder" className="detail-folder" title={`Folder: ${folderName}`}>
                  <span className="detail-folder-name">{folderName}</span>
                </Tag>
              )}
            </div>
            <h1 className="detail-title">{item.name}</h1>
          </div>
        </div>
        {!onBack && actions}
      </header>
      {onBack && connect}
    </>
  );
}
