import { describe, expect, it } from "vitest";

import { cardProblem, digitsOnly, formatExpiry, groupNumber, maskNumber, parseExpiry } from "./cardFields";

describe("card numbers", () => {
  it("drops spaces and dashes", () => {
    expect(digitsOnly("4111 1111-1111 1111")).toBe("4111111111111111");
  });

  it("groups digits in fours for reading", () => {
    expect(groupNumber("4111111111111111")).toBe("4111 1111 1111 1111");
    expect(groupNumber("378282246310005")).toBe("3782 8224 6310 005");
    expect(groupNumber("4111 1111")).toBe("4111 1111");
    expect(groupNumber("")).toBe("");
  });

  it("hides all but the last four digits", () => {
    expect(maskNumber("4111111111111111")).toBe("•••• 1111");
    expect(maskNumber("4111 1111 1111 4242")).toBe("•••• 4242");
    expect(maskNumber("12")).toBe("••••");
    expect(maskNumber("")).toBe("••••");
  });
});

describe("expiry dates", () => {
  it("shows a stored date as MM/YY", () => {
    expect(formatExpiry("09", "2030")).toBe("09/30");
    expect(formatExpiry("", "")).toBe("");
    expect(formatExpiry("09", "")).toBe("09/");
    // A year that is not in this century is shown whole rather than cut short.
    expect(formatExpiry("09", "1999")).toBe("09/1999");
  });

  it("reads the usual ways of writing one", () => {
    expect(parseExpiry("09/30")).toEqual({ month: "09", year: "2030" });
    expect(parseExpiry("9/30")).toEqual({ month: "09", year: "2030" });
    expect(parseExpiry("0930")).toEqual({ month: "09", year: "2030" });
    expect(parseExpiry("09 / 2030")).toEqual({ month: "09", year: "2030" });
    expect(parseExpiry("09-30")).toEqual({ month: "09", year: "2030" });
    expect(parseExpiry(" 12/31 ")).toEqual({ month: "12", year: "2031" });
  });

  it("treats an empty box as no expiry", () => {
    expect(parseExpiry("")).toEqual({ month: "", year: "" });
    expect(parseExpiry("   ")).toEqual({ month: "", year: "" });
  });

  it("refuses what is not a date", () => {
    expect(parseExpiry("13/30")).toBeNull();
    expect(parseExpiry("00/30")).toBeNull();
    expect(parseExpiry("09/3")).toBeNull();
    expect(parseExpiry("09/30/1")).toBeNull();
    expect(parseExpiry("soon")).toBeNull();
    expect(parseExpiry("09")).toBeNull();
  });
});

describe("cardProblem", () => {
  const fine = { number: "4111 1111 1111 1111", expiry: "09/30", code: "123", pin: "4321" };

  it("accepts a good card and an empty one", () => {
    expect(cardProblem(fine)).toBeNull();
    expect(cardProblem({ number: "", expiry: "", code: "", pin: "" })).toBeNull();
  });

  it("explains each part that is wrong", () => {
    expect(cardProblem({ ...fine, number: "4111" })).toMatch(/12 to 19 digits/);
    expect(cardProblem({ ...fine, number: "4111 1111 1111 111x" })).toMatch(/12 to 19 digits/);
    expect(cardProblem({ ...fine, expiry: "13/30" })).toMatch(/MM\/YY/);
    expect(cardProblem({ ...fine, code: "12" })).toMatch(/3 or 4 digits/);
    expect(cardProblem({ ...fine, pin: "12" })).toMatch(/4 to 12 digits/);
  });
});
