/** Joins class names, skipping anything falsy: `cx("btn", small && "btn-small")`. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}
