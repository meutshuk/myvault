/** What the phone's extra-keys row sends, and how Ctrl and Alt change the next typed key. */

export type Modifiers = { ctrl: boolean; alt: boolean };

export const NO_MODIFIERS: Modifiers = { ctrl: false, alt: false };

export type ExtraKeyId = "esc" | "tab" | "up" | "down" | "left" | "right" | "home" | "end" | "pgup" | "pgdn";

const ESC = "\x1b";

/** The arrows and friends change form when a program (vim, less, htop) asks for application mode. */
const CURSOR_FINAL: Partial<Record<ExtraKeyId, string>> = {
  up: "A",
  down: "B",
  right: "C",
  left: "D",
  home: "H",
  end: "F",
};

/** The bytes for one extra key. Ctrl and Alt combine with it the way a keyboard would. */
export function extraKeyText(key: ExtraKeyId, applicationCursor: boolean, mods: Modifiers = NO_MODIFIERS): string {
  if (key === "esc") return ESC;
  if (key === "tab") return mods.alt ? `${ESC}\t` : "\t";
  if (key === "pgup") return `${ESC}[5~`;
  if (key === "pgdn") return `${ESC}[6~`;
  const final = CURSOR_FINAL[key];
  if (!final) return "";
  if (mods.ctrl || mods.alt) {
    // xterm's modifier parameter: 1 + shift(1) + alt(2) + ctrl(4)
    const param = 1 + (mods.alt ? 2 : 0) + (mods.ctrl ? 4 : 0);
    return `${ESC}[1;${param}${final}`;
  }
  return `${ESC}${applicationCursor ? "O" : "["}${final}`;
}

/** The control character for a typed one: Ctrl+C is 0x03, Ctrl+[ is Esc. Others pass through. */
export function controlChar(char: string): string {
  if (char.length !== 1) return char;
  const code = char.charCodeAt(0);
  if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) return String.fromCharCode(code & 0x1f);
  switch (char) {
    case "@":
    case " ":
      return "\x00";
    case "[":
      return ESC;
    case "\\":
      return "\x1c";
    case "]":
      return "\x1d";
    case "^":
      return "\x1e";
    case "_":
      return "\x1f";
    case "?":
      return "\x7f";
    default:
      return char;
  }
}

/**
 * What the terminal should send for text the soft keyboard produced while Ctrl or Alt was
 * armed. Only a single typed character is changed; a paste or an escape sequence from the
 * terminal itself goes through as it is.
 */
export function applyModifiers(input: string, mods: Modifiers): string {
  if (input.length !== 1 && !(input.length === 2 && input.codePointAt(0)! > 0xffff)) return input;
  let out = input;
  if (mods.ctrl) out = controlChar(out);
  if (mods.alt) out = `${ESC}${out}`;
  return out;
}

/** True when the keyboard event would change what the next character means. */
export function hasModifier(mods: Modifiers): boolean {
  return mods.ctrl || mods.alt;
}

/** The symbols a phone keyboard hides two screens deep, and that shells need constantly. */
export const SYMBOL_KEYS = ["|", "~", "/", "-", "_", "$"] as const;
