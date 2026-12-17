import { useState } from "react";

import { Icon, type IconName } from "./Icon";

type Props = {
  /** The type icon, shown when there is no picture or it will not load. */
  icon: IconName;
  /** A small picture of the site (a PNG data URL) saved with the login, if there is one. */
  image?: string | null;
  size: number;
};

/** A login's picture of its site, or the icon for its type. Decorative: the row's text names it. */
export function Glyph({ icon, image, size }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  if (image && failed !== image) {
    return <img className="mv-glyph-img" src={image} alt="" width={size} height={size} draggable={false} onError={() => setFailed(image)} />;
  }
  return <Icon name={icon} size={size} />;
}
