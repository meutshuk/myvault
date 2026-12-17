import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";

type Props = { label: string; value: string; onChange: (value: string) => void };

export function EmailField({ label, value, onChange }: Props) {
  return (
    <Field label={label} htmlFor="welcome-email">
      <div className="input-group">
        <Icon name="mail" />
        <input
          id="welcome-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </Field>
  );
}
