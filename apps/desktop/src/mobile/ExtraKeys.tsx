import { cx } from "../lib/cx";
import { SYMBOL_KEYS, type ExtraKeyId, type Modifiers } from "../features/terminal/keys";

type Props = {
  disabled: boolean;
  mods: Modifiers;
  onToggle: (mod: keyof Modifiers) => void;
  onKey: (key: ExtraKeyId) => void;
  onText: (text: string) => void;
  onPaste: () => void;
};

const KEYS: { id: ExtraKeyId; label: string; name: string }[] = [
  { id: "esc", label: "Esc", name: "Escape" },
  { id: "tab", label: "Tab", name: "Tab" },
  { id: "left", label: "←", name: "Left arrow" },
  { id: "down", label: "↓", name: "Down arrow" },
  { id: "up", label: "↑", name: "Up arrow" },
  { id: "right", label: "→", name: "Right arrow" },
  { id: "home", label: "Home", name: "Home" },
  { id: "end", label: "End", name: "End" },
  { id: "pgup", label: "PgUp", name: "Page up" },
  { id: "pgdn", label: "PgDn", name: "Page down" },
];

/**
 * Keeps the phone keyboard open: pressing a key here must not move focus off the terminal's
 * input, or Android would hide the keyboard on every tap.
 */
const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

/** The row above the keyboard with the keys a phone keyboard does not have. */
export function ExtraKeys({ disabled, mods, onToggle, onKey, onText, onPaste }: Props) {
  return (
    <div className="m-extra-keys" role="toolbar" aria-label="Terminal keys">
      {(["ctrl", "alt"] as const).map((mod) => (
        <button
          key={mod}
          type="button"
          className={cx("m-extra-key", "is-mod", mods[mod] && "is-armed")}
          aria-pressed={mods[mod]}
          disabled={disabled}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => onToggle(mod)}
        >
          {mod === "ctrl" ? "Ctrl" : "Alt"}
        </button>
      ))}
      {KEYS.map((key) => (
        <button
          key={key.id}
          type="button"
          className="m-extra-key"
          aria-label={key.name}
          disabled={disabled}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => onKey(key.id)}
        >
          {key.label}
        </button>
      ))}
      {SYMBOL_KEYS.map((symbol) => (
        <button
          key={symbol}
          type="button"
          className="m-extra-key"
          aria-label={`Type ${symbol}`}
          disabled={disabled}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onClick={() => onText(symbol)}
        >
          {symbol}
        </button>
      ))}
      <button
        type="button"
        className="m-extra-key"
        disabled={disabled}
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={onPaste}
      >
        Paste
      </button>
    </div>
  );
}
