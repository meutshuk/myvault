import { Icon, type IconName } from "../../components/Icon";

type Props = {
  /** Names the colour the option takes, such as "login" for `is-login`. */
  tone: "login" | "card" | "key" | "host" | "note";
  icon: IconName;
  label: string;
  onClick: () => void;
};

/** One row of the "what do you want to add?" picker: an icon, a label and an arrow. */
export function PickerOption({ tone, icon, label, onClick }: Props) {
  return (
    <button type="button" className={`picker-option is-${tone}`} onClick={onClick}>
      <Icon name={icon} size={20} />
      <span className="picker-label">{label}</span>
      <Icon name="forward" />
    </button>
  );
}
