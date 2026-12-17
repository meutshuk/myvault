import { groupCode } from "./format";

type Props = {
  code: string;
  /** Seconds until the code changes, and how long each code lasts. */
  remainingSecs: number;
  period: number;
  onCopy?: () => void;
};

/** A one-time code with a thin bar for the time left. Copies when clicked, if it can. */
export function TotpBadge({ code, remainingSecs, period, onCopy }: Props) {
  const grouped = groupCode(code);
  const label = `One-time code ${grouped.replace(" ", ", ")}, ${remainingSecs} seconds left`;
  const body = (
    <>
      <span className="mv-totp-code">{grouped}</span>
      <span className="mv-totp-bar" aria-hidden="true">
        <span style={{ width: `${Math.max(0, Math.min(100, (remainingSecs / period) * 100))}%` }} />
      </span>
    </>
  );
  return onCopy ? (
    <button type="button" className="mv-totp" onClick={onCopy} aria-label={`${label}. Copy`}>
      {body}
    </button>
  ) : (
    <div className="mv-totp" role="group" aria-label={label}>
      {body}
    </div>
  );
}
