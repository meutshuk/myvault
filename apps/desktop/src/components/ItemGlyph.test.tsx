import { fireEvent, render } from "@testing-library/react";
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

  it("shows the site's own picture instead of the type icon when the item has one", () => {
    const { container } = render(<ItemGlyph type="login" icon="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" />);
    const glyph = container.firstElementChild!;
    expect(glyph).toHaveClass("glyph", "glyph-small", "glyph-login", "glyph-has-image");
    expect(glyph).toHaveAttribute("aria-hidden", "true");
    const picture = glyph.querySelector("img")!;
    expect(picture).toHaveAttribute("src", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");
    expect(picture).toHaveAttribute("alt", "");
    expect(glyph.querySelector("svg")).toBeNull();
  });

  it("goes back to the type icon when the picture will not load", () => {
    const { container } = render(<ItemGlyph type="login" icon="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container.firstElementChild).not.toHaveClass("glyph-has-image");
  });

  it("keeps the type icon for an item with no picture, or an empty one", () => {
    for (const icon of [undefined, null, ""]) {
      const { container } = render(<ItemGlyph type="login" icon={icon} />);
      expect(container.querySelector("img")).toBeNull();
      expect(container.querySelector("svg")).not.toBeNull();
    }
  });

  it("can be large, with a bigger icon", () => {
    const small = render(<ItemGlyph type="login" />).container.querySelector("svg")!;
    const large = render(<ItemGlyph type="login" size="large" />).container.querySelector("svg")!;
    expect(large.parentElement).toHaveClass("glyph-large");
    expect(Number(large.getAttribute("width"))).toBeGreaterThan(Number(small.getAttribute("width")));
  });
});
