import { useEffect, useRef, useState } from "react";

import { Button } from "../components/Button";
import { ErrorText } from "../components/ErrorText";
import { GeneratorOptions } from "../components/GeneratorOptions";
import { Icon } from "../components/Icon";
import { api, toMessage, type PasswordOptions } from "../lib/ipc";
import { DEFAULT_PASSWORD_OPTIONS } from "../lib/passwordOptions";
import "../features/items/editor.css";

type Props = {
  /** How long a copied password stays on the clipboard, for the notice. */
  clearSecs: number;
};

/**
 * The generator tab: make a password, change what it is made of, copy it. The copy goes
 * through Rust, which clears the clipboard on the usual timer. Nothing here is saved.
 */
export function GeneratorScreen({ clearSecs }: Props) {
  const [options, setOptions] = useState<PasswordOptions>(DEFAULT_PASSWORD_OPTIONS);
  const [password, setPassword] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  function generate(next: PasswordOptions) {
    const ticket = ++latest.current;
    setError(null);
    setCopied(false);
    api
      .generatePassword(next)
      .then((value) => {
        if (ticket === latest.current) setPassword(value);
      })
      .catch((err) => {
        if (ticket === latest.current) setError(toMessage(err));
      });
  }

  // The first password, made when the tab opens; later ones come from the controls below.
  useEffect(() => {
    let active = true;
    api
      .generatePassword(DEFAULT_PASSWORD_OPTIONS)
      .then((value) => {
        if (active && latest.current === 0) setPassword(value);
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);

  async function copy() {
    setError(null);
    try {
      await api.generatorCopy(password);
      setCopied(true);
    } catch (err) {
      setError(toMessage(err));
    }
  }

  return (
    <div className="m-pane m-generator">
      <section className="card m-generated" aria-label="Generated password">
        <output className="m-generated-value mono" aria-live="polite">
          {password || "…"}
        </output>
        <div className="m-generated-actions">
          <Button variant="primary" onClick={() => void copy()} disabled={!password}>
            <Icon name="copy" size={18} />
            Copy
          </Button>
          <Button onClick={() => generate(options)}>
            <Icon name="generate" size={18} />
            New password
          </Button>
        </div>
        {copied && (
          <p className="muted m-generated-note" role="status">
            Copied. The clipboard clears in {clearSecs} s.
          </p>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </section>

      <section className="card m-generator-options">
        <GeneratorOptions
          options={options}
          onChange={(next) => {
            setOptions(next);
            generate(next);
          }}
        />
      </section>
    </div>
  );
}
