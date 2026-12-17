import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ItemType } from "../lib/ipc";
import { ItemGlyph } from "./ItemGlyph";

describe("ItemGlyph", () => {
  it.each<ItemType>(["login", "note", "card", "ssh_host", "ssh_key"])("is a decoration coloured for %s", (type) => {
    const { container } = render(<ItemGlyph type={type} />);
    const glyph = container.firstElementChild!;
    expect(glyph).toHaveClass("glyph", "glyph-small", `glyph-${type}`);
    expect(glyph).toHaveAttribute("aria-hidden", "true");
    expect(glyph.querySelector("svg")).not.toBeNull();
  });

  it("can be large, with a bigger icon", () => {
    const small = render(<ItemGlyph type="login" />).container.querySelector("svg")!;
    const large = render(<ItemGlyph type="login" size="large" />).container.querySelector("svg")!;
    expect(large.parentElement).toHaveClass("glyph-large");
    expect(Number(large.getAttribute("width"))).toBeGreaterThan(Number(small.getAttribute("width")));
  });
});
