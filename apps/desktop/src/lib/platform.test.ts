import { afterEach, describe, expect, it, vi } from "vitest";

import { isAndroid } from "./platform";

afterEach(() => vi.restoreAllMocks());

describe("isAndroid", () => {
  it("is true for the Android webview user agent", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Linux; Android 16; Pixel 6 Pro) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36",
    );
    expect(isAndroid()).toBe(true);
  });

  it("is false on the desktop", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    );
    expect(isAndroid()).toBe(false);
  });
});
