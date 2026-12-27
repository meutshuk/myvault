import { IconButton } from "./Button";
import { Icon, type IconName } from "./Icon";
import { ItemGlyph } from "./ItemGlyph";

export type RowAction = { icon: IconName; label: string; run: () => void };

type Props = {
  type: string;
  icon: IconName;
  image?: string | null;
  title: string;
  subtitle?: string;
  favorite?: boolean;
  onOpen: () => void;
  /** What can be done without opening the item, such as copying its password. */
  actions?: RowAction[];
};

/** An item in a list. The row opens it; the buttons at the end act on it from here. */
export function ItemRow({ type, icon, image, title, subtitle, favorite = false, onOpen, actions = [] }: Props) {
  return (
    <li className="mv-itemrow">
      <button type="button" className="mv-itemrow-open" onClick={onOpen}>
        <ItemGlyph type={type} icon={icon} image={image} />
        <span className="mv-row-text">
          <span className="mv-itemrow-name">
            <span className="mv-row-title">{title}</span>
            {favorite ? (
              <>
                <Icon name="starFill" size={14} />
                <span className="mv-hidden">, favorite</span>
              </>
            ) : null}
          </span>
          {subtitle ? <span className="mv-row-sub">{subtitle}</span> : null}
        </span>
      </button>
      {actions.map((action) => (
        <IconButton key={action.label} icon={action.icon} label={action.label} onClick={action.run} />
      ))}
    </li>
  );
}
