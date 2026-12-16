import { Icon } from "./Icon";
import "./password-complexity.css";

type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Good" | "Strong";
};

function evaluatePasswordStrength(pwd: string): PasswordStrength {
  if (pwd.length < 8) return { score: 0, label: "Too short" };
  let score = 1;
  const variety = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((pattern) => pattern.test(pwd)).length;
  if (variety >= 2 && pwd.length >= 10) score++;
  if (variety >= 3 && pwd.length >= 12) score++;
  if (pwd.length >= 16 || (variety >= 3 && pwd.length >= 14)) score++;
  const labels = ["Too short", "Weak", "Fair", "Good", "Strong"] as const;
  return { score: score as PasswordStrength["score"], label: labels[score] };
}

/** Rough entropy from length and the character sets used. */
function estimateBits(pwd: string): number {
  const pool =
    (/[a-z]/.test(pwd) ? 26 : 0) +
    (/[A-Z]/.test(pwd) ? 26 : 0) +
    (/[0-9]/.test(pwd) ? 10 : 0) +
    (/[^a-zA-Z0-9]/.test(pwd) ? 33 : 0);
  return pool === 0 ? 0 : Math.round(pwd.length * Math.log2(pool));
}

export function Complexity({ password, confirm }: { password: string; confirm: string }) {
  const strength = evaluatePasswordStrength(password);
  const checks = [
    { label: "12+ characters", met: password.length >= 12 },
    { label: "Upper & lowercase", met: /[a-z]/.test(password) && /[A-Z]/.test(password) },
    { label: "Number & symbol", met: /[0-9]/.test(password) && /[^a-zA-Z0-9]/.test(password) },
    { label: "Passwords match", met: password.length > 0 && password === confirm },
  ];
  return (
    <div className={`complexity strength is-${strength.score}`}>
      <div className="complexity-head">
        <span className="complexity-title">Complexity</span>
        <span className="complexity-score mono">
          {password.length > 0 ? `${estimateBits(password)} bits • ${strength.label}` : "Not set"}
        </span>
      </div>
      <span className="strength-segments" aria-hidden="true">
        {[1, 2, 3, 4].map((segment) => (
          <span key={segment} className={segment <= strength.score ? "is-on" : undefined} />
        ))}
      </span>
      <ul className="complexity-checks">
        {checks.map((check) => (
          <li key={check.label} className={check.met ? "is-met" : undefined}>
            <Icon name={check.met ? "checkCircle" : "circle"} size={16} />
            {check.label}
            <span className="visually-hidden">{check.met ? ", done" : ", not yet"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

