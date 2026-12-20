import { IconButton } from "./Button";

type Props = {
  /** What is being copied, such as "password". The button reads "Copy password". */
  label: string;
  /** Shows a tick instead of the copy icon, for the moment after it was copied. */
  done?: boolean;
  onCopy: () => void;
};

/** The small copy button beside a value. Every copy button in the app is this one. */
export function CopyButton({ label, done = false, onCopy }: Props) {
  return <IconButton icon={done ? "check" : "copy"} label={`Copy ${label}`} done={done} onClick={onCopy} />;
}
