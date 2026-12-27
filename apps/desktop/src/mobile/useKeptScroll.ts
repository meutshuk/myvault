import { useLayoutEffect, useRef } from "react";

/** A hidden element forgets how far it was scrolled, so this keeps it for when it is back. */
export function useKeptScroll(hidden: boolean) {
  const scroller = useRef<HTMLDivElement>(null);
  const saved = useRef(0);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    element.scrollTop = saved.current;
    return () => {
      saved.current = element.scrollTop;
    };
  }, [hidden]);
  return scroller;
}
