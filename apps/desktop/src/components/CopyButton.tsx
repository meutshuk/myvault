import { IconButton } from "./Button";

type Props = {
  /** What is being copied, such as "password". The button reads "Copy password". */
  label: string;
  onCopy: () => void;
};

/** The small copy button beside a value. */
export function CopyButton({ label, onCopy }: Props) {
  return <IconButton icon="copy" label={`Copy ${label}`} onClick={onCopy} />;
}
