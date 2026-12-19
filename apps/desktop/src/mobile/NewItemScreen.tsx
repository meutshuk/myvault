import type { IconName } from "../components/Icon";
import { PickerOption } from "../features/vault/PickerOption";
import type { ItemType } from "../lib/ipc";

export type NewKind = ItemType;

const OPTIONS: { kind: NewKind; tone: "login" | "card" | "key" | "host" | "note"; icon: IconName; label: string }[] = [
  { kind: "login", tone: "login", icon: "login", label: "Create a login" },
  { kind: "card", tone: "card", icon: "card", label: "Add a credit card" },
  { kind: "ssh_key", tone: "key", icon: "key", label: "Store an SSH key" },
  { kind: "ssh_host", tone: "host", icon: "terminal", label: "Store an SSH host" },
  { kind: "note", tone: "note", icon: "note", label: "Create a secure note" },
];

type Props = { onChoose: (kind: NewKind) => void };

/** Choose what to add. Each option opens its own editor. */
export function NewItemScreen({ onChoose }: Props) {
  return (
    <div className="m-pane">
      <p className="muted m-picker-intro">Choose what you want to store encrypted in MyVault.</p>
      <div className="m-picker">
        {OPTIONS.map((option) => (
          <PickerOption
            key={option.kind}
            tone={option.tone}
            icon={option.icon}
            label={option.label}
            onClick={() => onChoose(option.kind)}
          />
        ))}
      </div>
    </div>
  );
}
