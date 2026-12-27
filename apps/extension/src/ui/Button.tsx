import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

import { Icon, type IconName } from "./Icon";

type Variant = "primary" | "secondary" | "ghost" | "danger";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> & {
  ref?: Ref<HTMLButtonElement>;
  variant?: Variant;
  icon?: IconName;
  /** A smaller one, for a header or the end of a row. */
  compact?: boolean;
  children: ReactNode;
};

export function Button({ variant = "primary", icon, compact = false, children, type = "button", ...rest }: Props) {
  return (
    <button type={type} className={`mv-btn mv-btn-${variant}${compact ? " mv-btn-compact" : ""}`} {...rest}>
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </button>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children"> & {
  icon: IconName;
  /** The accessible name; icons alone say nothing to a screen reader. */
  label: string;
};

export function IconButton({ icon, label, type = "button", ...rest }: IconButtonProps) {
  return (
    <button type={type} className="mv-icon-btn" aria-label={label} title={label} {...rest}>
      <Icon name={icon} size={18} />
    </button>
  );
}
