import { useCallback, useEffect, useState } from "react";

import { Button, Secret } from "../../ui";
import { send } from "../ipc";
import { strengthLabel } from "../items";
import { useCopyValue } from "../useCopy";

type Options = { length: number; uppercase: boolean; lowercase: boolean; digits: boolean; symbols: boolean };

const SETS: { key: "uppercase" | "lowercase" | "digits" | "symbols"; label: string }[] = [
  { key: "uppercase", label: "Uppercase (A–Z)" },
  { key: "lowercase", label: "Lowercase (a–z)" },
  { key: "digits", label: "Numbers (0–9)" },
  { key: "symbols", label: "Symbols (!@#$%^&*)" },
];

export function Generator({ onSave }: { onSave: (password: string) => void }) {
  const [options, setOptions] = useState<Options>({ length: 18, uppercase: true, lowercase: true, digits: true, symbols: true });
  const [result, setResult] = useState<{ password: string; bits: number } | null>(null);
  const copy = useCopyValue();
  const [round, setRound] = useState(0);

  useEffect(() => {
    let live = true;
    send<{ password: string; bits: number }>({ type: "generate_password", options })
      .then((next) => live && setResult(next))
      .catch(() => live && setResult(null));
    return () => {
      live = false;
    };
  }, [options, round]);

  const regenerate = useCallback(() => setRound((n) => n + 1), []);

  function toggle(key: (typeof SETS)[number]["key"]) {
    setOptions((current) => {
      const next = { ...current, [key]: !current[key] };
      // At least one kind of character has to stay on.
      return SETS.some((set) => next[set.key]) ? next : current;
    });
  }

  return (
    <>
      <section className="mv-card mv-stack" aria-label="Generated password">
        <output className="mv-generated mono" aria-live="polite">
          {result ? <Secret value={result.password} /> : "…"}
        </output>
        {result ? (
          <p className="mv-note">
            {strengthLabel(result.bits)}, {result.password.length} characters
          </p>
        ) : null}
        <div className="mv-acts">
          <Button icon="copy" onClick={() => result && void copy("Password", result.password)} disabled={!result}>
            Copy
          </Button>
          <Button variant="secondary" icon="generate" onClick={regenerate}>
            New password
          </Button>
        </div>
      </section>

      <section className="mv-card mv-settings" aria-label="Options">
        <label className="mv-check">
          <span>Length</span>
          <input
            type="range"
            min={8}
            max={64}
            value={options.length}
            aria-label="Length"
            onChange={(event) => setOptions((current) => ({ ...current, length: Number(event.target.value) }))}
          />
          <span className="mono">{options.length}</span>
        </label>
        {SETS.map((set) => (
          <label key={set.key} className="mv-check">
            <span>{set.label}</span>
            <input type="checkbox" role="switch" className="mv-switch" checked={options[set.key]} onChange={() => toggle(set.key)} />
          </label>
        ))}
      </section>

      <Button variant="secondary" icon="plus" disabled={!result} onClick={() => result && onSave(result.password)}>
        Save as new login
      </Button>
      <p className="mv-note">
        Passwords are made on this device and are not stored until you save them.
      </p>
    </>
  );
}
