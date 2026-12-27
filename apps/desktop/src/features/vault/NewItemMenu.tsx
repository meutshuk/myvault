import type { ReactNode } from "react";

import { Menu } from "../../components/Menu";
import type { ItemType } from "../../lib/ipc";
import { KIND_ORDER, KINDS } from "../../lib/kinds";

type Props = {
  className: string;
  /** Names the button when it is only an icon. */
  label?: string;
  children: ReactNode;
  onNew: (type: ItemType) => void;
};

/** The button that adds an item: it asks which kind first. */
export function NewItemMenu({ className, label, children, onNew }: Props) {
  return (
    <Menu
      className={className}
      label={label}
      menuLabel="New item"
      options={KIND_ORDER.map((type) => ({
        key: type,
        label: KINDS[type].one,
        icon: KINDS[type].icon,
        onSelect: () => onNew(type),
      }))}
    >
      {children}
    </Menu>
  );
}
