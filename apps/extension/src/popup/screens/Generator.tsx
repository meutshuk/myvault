import { useCallback, useEffect, useState } from "react";

import { Button, Icon } from "../../ui";
import { copyText } from "../clipboard";
import { send } from "../ipc";
import { strengthLabel } from "../items";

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
  const [copied, setCopied] = useState(false);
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

  async function copy() {
    if (result && (await copyText(result.password))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  }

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
        <div className="mv-section-head">
          <span>Generated password</span>
          {result ? <span className="mv-tag">{strengthLabel(result.bits)} · {Math.round(result.bits)} bits</span> : null}
        </div>
        <output className="mv-generated mono" aria-live="polite">
          {result?.password ?? "…"}
        </output>
        <div className="mv-chips">
          <Button variant="secondary" icon={copied ? "check" : "copy"} onClick={copy} disabled={!result}>
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button variant="secondary" icon="generate" onClick={regenerate}>
            Regenerate
          </Button>
        </div>
      </section>

      <section className="mv-card mv-stack" aria-label="Options">
        <label className="mv-slider">
          <span className="mv-section-head">
            <span>Length</span>
            <span className="mono">{options.length}</span>
          </span>
          <input
            type="range"
            min={8}
            max={64}
            value={options.length}
            aria-label="Length"
            onChange={(event) => setOptions((current) => ({ ...current, length: Number(event.target.value) }))}
          />
        </label>
        {SETS.map((set) => (
          <label key={set.key} className="mv-check">
            <span>{set.label}</span>
            <input type="checkbox" checked={options[set.key]} onChange={() => toggle(set.key)} />
          </label>
        ))}
      </section>

      <Button icon="plus" disabled={!result} onClick={() => result && onSave(result.password)}>
        Save as new login
      </Button>
      <p className="mv-note">
        <Icon name="info" size={13} /> Passwords are made on this device and are not stored until you save them.
      </p>
    </>
  );
}
