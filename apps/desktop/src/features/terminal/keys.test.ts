import { describe, expect, it } from "vitest";

import { applyModifiers, controlChar, extraKeyText, hasModifier, NO_MODIFIERS } from "./keys";

describe("extraKeyText", () => {
  it("sends Esc and Tab", () => {
    expect(extraKeyText("esc", false)).toBe("\x1b");
    expect(extraKeyText("tab", false)).toBe("\t");
  });

  it("uses normal cursor keys, and application ones when a program asks", () => {
    expect(extraKeyText("up", false)).toBe("\x1b[A");
    expect(extraKeyText("down", false)).toBe("\x1b[B");
    expect(extraKeyText("right", false)).toBe("\x1b[C");
    expect(extraKeyText("left", false)).toBe("\x1b[D");
    expect(extraKeyText("up", true)).toBe("\x1bOA");
    expect(extraKeyText("left", true)).toBe("\x1bOD");
    expect(extraKeyText("home", false)).toBe("\x1b[H");
    expect(extraKeyText("end", true)).toBe("\x1bOF");
  });

  it("sends the page keys", () => {
    expect(extraKeyText("pgup", false)).toBe("\x1b[5~");
    expect(extraKeyText("pgdn", true)).toBe("\x1b[6~");
  });

  it("adds the modifier parameter when Ctrl or Alt is armed", () => {
    expect(extraKeyText("left", false, { ctrl: true, alt: false })).toBe("\x1b[1;5D");
    expect(extraKeyText("right", true, { ctrl: false, alt: true })).toBe("\x1b[1;3C");
    expect(extraKeyText("up", false, { ctrl: true, alt: true })).toBe("\x1b[1;7A");
    expect(extraKeyText("tab", false, { ctrl: false, alt: true })).toBe("\x1b\t");
  });
});

describe("controlChar", () => {
  it("turns letters into control codes, either case", () => {
    expect(controlChar("c")).toBe("\x03");
    expect(controlChar("C")).toBe("\x03");
    expect(controlChar("d")).toBe("\x04");
    expect(controlChar("z")).toBe("\x1a");
    expect(controlChar("a")).toBe("\x01");
  });

  it("handles the punctuation shells use", () => {
    expect(controlChar("[")).toBe("\x1b");
    expect(controlChar("\\")).toBe("\x1c");
    expect(controlChar("]")).toBe("\x1d");
    expect(controlChar(" ")).toBe("\x00");
    expect(controlChar("?")).toBe("\x7f");
  });

  it("leaves everything else alone", () => {
    expect(controlChar("5")).toBe("5");
    expect(controlChar("é")).toBe("é");
    expect(controlChar("ab")).toBe("ab");
  });
});

describe("applyModifiers", () => {
  it("does nothing with no modifier armed", () => {
    expect(applyModifiers("c", NO_MODIFIERS)).toBe("c");
  });

  it("makes Ctrl+C and Ctrl+D from typed letters", () => {
    expect(applyModifiers("c", { ctrl: true, alt: false })).toBe("\x03");
    expect(applyModifiers("d", { ctrl: true, alt: false })).toBe("\x04");
  });

  it("prefixes Esc for Alt, and combines with Ctrl", () => {
    expect(applyModifiers("b", { ctrl: false, alt: true })).toBe("\x1bb");
    expect(applyModifiers("f", { ctrl: true, alt: true })).toBe("\x1b\x06");
  });

  it("leaves a paste or an escape sequence untouched", () => {
    expect(applyModifiers("ls -la", { ctrl: true, alt: true })).toBe("ls -la");
    expect(applyModifiers("\x1b[A", { ctrl: true, alt: false })).toBe("\x1b[A");
  });

  it("treats one emoji as one typed character", () => {
    expect(applyModifiers("😀", { ctrl: true, alt: false })).toBe("😀");
    expect(applyModifiers("😀", { ctrl: false, alt: true })).toBe("\x1b😀");
  });
});

describe("hasModifier", () => {
  it("is true when either is armed", () => {
    expect(hasModifier(NO_MODIFIERS)).toBe(false);
    expect(hasModifier({ ctrl: true, alt: false })).toBe(true);
    expect(hasModifier({ ctrl: false, alt: true })).toBe(true);
  });
});
