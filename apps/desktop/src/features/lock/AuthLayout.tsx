import type { ReactNode } from "react";

import { Icon } from "../../components/Icon";
import { BrandMark } from "../vault/TopBar";
import "./auth.css";

type Props = {
  title: string;
  sub?: ReactNode;
  /** Shown above the title, such as the account setup steps. */
  above?: ReactNode;
  children: ReactNode;
  /** Shown under the card, such as a sign-out link. */
  after?: ReactNode;
};

/** The frame shared by sign-in, account setup and unlock: brand bar, centred card, security footer. */
export function AuthLayout({ title, sub, above, children, after }: Props) {
  return (
    <div className="auth-screen">
      <header className="auth-bar">
        <span className="auth-brand">
          <BrandMark size="large" />
          <span className="auth-brand-name">MyVault</span>
        </span>
        <span className="auth-badge">
          <Icon name="shieldCheck" size={16} />
          Zero-knowledge E2EE
        </span>
      </header>

      <main className="auth-main">
        {above}
        <div className="auth-intro">
          <h1 className="auth-title">{title}</h1>
          {sub && <p className="auth-sub">{sub}</p>}
        </div>
        <section className="auth-card">{children}</section>
        {after}
      </main>

      <footer className="auth-footer">
        <span className="auth-footer-group">
          <span className="mono">AES-256-GCM • Argon2id</span>
          <span>Local key derivation</span>
        </span>
        <span>SSH connects straight from this device</span>
      </footer>
    </div>
  );
}

/** Features in the design that are not built yet: shown, but switched off. */
export function SoonButton({ icon, children }: { icon: "fingerprint"; children: string }) {
  return (
    <>
      <div className="auth-or" aria-hidden="true">
        <span>or</span>
      </div>
      <button type="button" className="btn btn-large auth-wide" disabled aria-label={`${children}, coming soon`}>
        <Icon name={icon} />
        {children}
        <span className="soon">Soon</span>
      </button>
    </>
  );
}

/** A quiet way into the last-resort reset, for someone who has forgotten the master password. */
export function RecoveryKeyLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn-link" onClick={onClick}>
      Forgot master password?
    </button>
  );
}
