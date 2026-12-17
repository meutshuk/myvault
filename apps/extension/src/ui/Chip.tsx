import { Icon, type IconName } from "./Icon";

type Props = {
  icon: IconName;
  label: string;
  onClick: () => void;
  /** The accessible name when the visible label alone is unclear ("Copy username"). */
  title?: string;
  disabled?: boolean;
};

/** A small copy-style action, such as User / Pass under a login. */
export function Chip({ icon, label, onClick, title, disabled }: Props) {
  return (
    <button type="button" className="mv-chip" onClick={onClick} aria-label={title ?? label} disabled={disabled}>
      <Icon name={icon} size={13} />
      {label}
    </button>
  );
}
