import type { PasswordOptions } from "../lib/ipc";

const CHARACTER_SETS: { key: keyof Omit<PasswordOptions, "length">; label: string }[] = [
  { key: "uppercase", label: "A–Z" },
  { key: "lowercase", label: "a–z" },
  { key: "digits", label: "0–9" },
  { key: "symbols", label: "Symbols" },
];

type GeneratorProps = {
  options: PasswordOptions;
  onChange: (options: PasswordOptions) => void;
};

export function GeneratorOptions({ options, onChange }: GeneratorProps) {
  const enabledSets = CHARACTER_SETS.filter((set) => options[set.key]).length;
  return (
    <fieldset className="generator">
      <legend className="visually-hidden">Password generator options</legend>
      <div className="generator-length">
        <label htmlFor="generator-length">Length</label>
        <input
          id="generator-length"
          type="range"
          min={8}
          max={64}
          value={options.length}
          onChange={(event) => onChange({ ...options, length: Number(event.target.value) })}
        />
        <output htmlFor="generator-length" className="mono">
          {options.length}
        </output>
      </div>
      <div className="generator-sets">
        {CHARACTER_SETS.map((set) => (
          <label key={set.key} className="checkbox">
            <input
              type="checkbox"
              checked={options[set.key]}
              // Keep at least one character set switched on.
              disabled={options[set.key] && enabledSets === 1}
              onChange={(event) => onChange({ ...options, [set.key]: event.target.checked })}
            />
            <span>{set.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
