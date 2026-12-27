import { Glyph } from "./Glyph";
import type { IconName } from "./Icon";

type Props = {
  /** The kind of item, which picks the colour of the tile. */
  type: string;
  icon: IconName;
  image?: string | null;
  large?: boolean;
};

/** The tile in front of an item's name: a picture of its site, or the icon of its kind. */
export function ItemGlyph({ type, icon, image, large = false }: Props) {
  return (
    <span className={`mv-tile mv-tile-${type}${image ? " has-image" : ""}${large ? " is-large" : ""}`}>
      <Glyph icon={icon} image={image} size={large ? (image ? 28 : 24) : image ? 22 : 18} />
    </span>
  );
}
