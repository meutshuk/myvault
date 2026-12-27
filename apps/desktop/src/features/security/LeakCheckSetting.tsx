import { ErrorText } from "../../components/ErrorText";
import { useSecurity } from "../../lib/security";

/** The leak check's row in Settings. What it does is explained on the Security screen. */
export function LeakCheckSetting() {
  const { check, leaks, turnOnLeaks, turnOffLeaks } = useSecurity();
  const on = check?.leak_check != null;
  return (
    <div className="settings-row">
      <div>
        <label className="settings-label" htmlFor="setting-leak_check">
          Leak check
        </label>
        <p className="settings-help" role="status">
          {leaks === "checking" ? (
            "Checking for leaks…"
          ) : leaks === "failed" ? (
            <ErrorText as="span">Couldn’t reach the leak service. You can try again on the Security screen.</ErrorText>
          ) : (
            "Asks Have I Been Pwned about your passwords. It gets 5 characters of a scrambled copy, never the password."
          )}
        </p>
      </div>
      <input
        id="setting-leak_check"
        type="checkbox"
        className="switch"
        checked={on}
        disabled={check === null}
        onChange={(event) => (event.target.checked ? turnOnLeaks() : turnOffLeaks())}
      />
    </div>
  );
}
