import { cleanIcon, isValidIcon, MAX_ICON_LEN } from "../src/background/siteIcon";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("cleanIcon", () => {
  it("keeps a small PNG data URL", () => {
    expect(isValidIcon(PNG)).toBe(true);
    expect(cleanIcon(PNG)).toBe(PNG);
  });

  it("drops anything else, since a page sent it and the core would refuse the whole login", () => {
    for (const bad of [
      "https://github.com/favicon.ico",
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      "data:image/png;base64,",
      "data:image/png;base64,AAAAAAAAAAAA",
      "data:image/png;base64,iVBORw0KGgo not base64!",
      "javascript:alert(1)",
      "",
      42,
      null,
      undefined,
      { a: 1 },
    ]) {
      expect(cleanIcon(bad)).toBeUndefined();
    }
  });

  it("drops one that is too big", () => {
    const big = `data:image/png;base64,iVBORw0KGgo${"A".repeat(MAX_ICON_LEN)}`;
    expect(cleanIcon(big)).toBeUndefined();
  });
});
