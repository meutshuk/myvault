import type { ReactNode } from "react";

import { cx } from "../lib/cx";

type Props = {
  children: ReactNode;
  /** p for its own line, span when it sits inside a row. */
  as?: "p" | "span";
  id?: string;
  className?: string;
};

/** A problem the person can act on. It is announced to screen readers when it appears. */
export function ErrorText({ as: Element = "p", className, ...rest }: Props) {
  return <Element className={cx("error-text", className)} role="alert" {...rest} />;
}
