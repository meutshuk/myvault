import type { ReactNode } from "react";

import { cx } from "../lib/cx";

type Option<T extends string> = { value: T; label: ReactNode };

type Props<T extends string> = {
  options: Option<T>[];
  value: T;
  /** Called on every click, including on the option that is already chosen. */
  onChange: (value: T) => void;
  /** Names the group. Give labelledBy instead when a visible label already says it. */
  label?: string;
  labelledBy?: string;
  className?: string;
};

/** A pill-shaped choice between a few options, one of which is always chosen. */
export function Segmented<T extends string>({ options, value, onChange, label, labelledBy, className }: Props<T>) {
  return (
    <div className={cx("segmented", className)} role="group" aria-label={label} aria-labelledby={labelledBy}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="segmented-option"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
