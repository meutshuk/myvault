import type { ComponentProps } from "react";

import { cx } from "../lib/cx";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant =
  | "default"
  | "primary"
  | "tonal"
  | "quiet"
  | "danger"
  | "danger-solid"
  | "link"
  | "link-danger";
export type ButtonSize = "default" | "small" | "large";

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  default: "",
  primary: "btn-primary",
  tonal: "btn-tonal",
  quiet: "btn-quiet",
  danger: "btn-danger",
  "danger-solid": "btn-danger-solid",
  link: "",
  "link-danger": "btn-link-danger",
};

type ButtonProps = Omit<ComponentProps<"button">, "type"> & {
  variant?: ButtonVariant;
  /** Link variants are text, so they have no size. */
  size?: ButtonSize;
  /** Defaults to "button", so a button inside a form never submits it by accident. */
  type?: "button" | "submit" | "reset";
};

/** The one button every screen uses; the variants map onto the `.btn` styles. */
export function Button({
  variant = "default",
  size = "default",
  type = "button",
  className,
  ...rest
}: ButtonProps) {
  const link = variant === "link" || variant === "link-danger";
  const classes = link
    ? cx("btn-link", VARIANT_CLASS[variant], className)
    : cx("btn", size !== "default" && `btn-${size}`, VARIANT_CLASS[variant], className);
  return <button type={type} className={classes} {...rest} />;
}

type IconButtonProps = Omit<ComponentProps<"button">, "type" | "children" | "aria-label"> & {
  icon: IconName;
  /** What the button does. It is the accessible name and the tooltip. */
  label: string;
  size?: "default" | "small";
  tone?: "default" | "danger" | "favorite";
  /** A bordered square like `Button`, instead of the plain icon used inside fields. */
  bordered?: boolean;
  /** Shows the confirming state, such as "copied". */
  done?: boolean;
  iconSize?: number;
  type?: "button" | "submit" | "reset";
};

/** An icon-only button. It always carries a label, since there is no text to read. */
export function IconButton({
  icon,
  label,
  size = "default",
  tone = "default",
  bordered = false,
  done = false,
  iconSize,
  type = "button",
  className,
  ...rest
}: IconButtonProps) {
  const classes = bordered
    ? cx("btn", "btn-icon", tone === "danger" && "is-danger", tone === "favorite" && "is-favorite", className)
    : cx("icon-btn", size === "small" && "is-small", tone === "danger" && "is-danger", done && "is-done", className);
  return (
    <button type={type} className={classes} aria-label={label} title={label} {...rest}>
      <Icon name={icon} size={iconSize} />
    </button>
  );
}
