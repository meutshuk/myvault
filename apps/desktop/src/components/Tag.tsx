import type { ComponentProps } from "react";

import { cx } from "../lib/cx";
import { Icon, type IconName } from "./Icon";

type TagProps = ComponentProps<"span"> & {
  /** neutral for a plain label, trust for good news, danger for a warning, dark for emphasis. */
  tone?: "neutral" | "trust" | "danger" | "dark";
  icon?: IconName;
};

/** A small rounded label: a status ("This device"), a file type or a folder. */
export function Tag({ tone = "neutral", icon, className, children, ...rest }: TagProps) {
  return (
    <span className={cx("tag", tone !== "neutral" && `tag-${tone}`, className)} {...rest}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}
