import { describe, expect, it } from "vitest";

import { groupCode } from "./codeFormat";

describe("groupCode", () => {
  it("splits a code in the middle for reading", () => {
    expect(groupCode("123456")).toBe("123 456");
    expect(groupCode("1234567")).toBe("1234 567");
    expect(groupCode("12345678")).toBe("1234 5678");
  });

  it("leaves a short code alone", () => {
    expect(groupCode("1234")).toBe("1234");
    expect(groupCode("")).toBe("");
  });
});
