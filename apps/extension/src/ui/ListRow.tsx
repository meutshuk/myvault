import type { ReactNode } from "react";

import { Glyph } from "./Glyph";
import { Icon, type IconName } from "./Icon";

type Props = {
  icon: IconName;
  /** A small picture of the site, shown in place of the icon. */
  image?: string | null;
  title: string;
  subtitle?: string;
  onClick: () => void;
  /** Replaces the chevron, e.g. a star. */
  trailing?: ReactNode;
};

/** An item in a list: type icon, name, one secondary line, chevron. */
export function ListRow({ icon, image, title, subtitle, onClick, trailing }: Props) {
  return (
    <button type="button" className="mv-row" onClick={onClick}>
      <span className="mv-row-glyph">
        <Glyph icon={icon} image={image} size={image ? 22 : 18} />
      </span>
      <span className="mv-row-text">
        <span className="mv-row-title">{title}</span>
        {subtitle ? <span className="mv-row-sub">{subtitle}</span> : null}
      </span>
      {trailing ?? <Icon name="chevronRight" size={18} className="mv-row-chevron" />}
    </button>
  );
}
