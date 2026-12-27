import { Icon } from "../../components/Icon";
import { checkedLabel, summarize, useSecurity } from "../../lib/security";
import "./security.css";

/** The password check in one line on Home, and the way to its screen. */
export function SecurityStrip({ onOpen }: { onOpen: () => void }) {
  const { check, error } = useSecurity();
  const { atRisk, text } = check ? summarize(check) : { atRisk: 0, text: "" };
  let title = "No password problems";
  let detail = text;
  if (atRisk > 0) title = atRisk === 1 ? "1 login needs attention" : `${atRisk} logins need attention`;
  else if (check) detail = checkedLabel(check.checked);
  else {
    title = "Security";
    detail = error ? "Couldn’t check your passwords" : "Checking your passwords…";
  }
  return (
    <button type="button" className={`card security-strip${atRisk > 0 ? " is-warn" : ""}`} onClick={onOpen}>
      <Icon name={atRisk > 0 ? "warning" : "shieldCheck"} size={24} />
      <span className="security-strip-text">
        <b>{title}</b>
        <span className="security-help">{detail}</span>
      </span>
      <Icon name="chevronRight" size={20} />
    </button>
  );
}
