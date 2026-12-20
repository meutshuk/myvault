import { Icon, type IconName } from "../../components/Icon";
import { Button } from "../../components/Button";
import type { Settings } from "../../lib/ipc";
import { ImpexPanel } from "../impex/ImpexPanel";
import { AccountPanel } from "../sync/AccountPanel";
import { SettingsPanel } from "./SettingsPanel";
import "./settings.css";

export type SettingsSection = "security" | "account" | "transfer";

const SECTIONS: { key: SettingsSection; label: string; icon: IconName }[] = [
  { key: "security", label: "Security", icon: "lock" },
  { key: "account", label: "Account and devices", icon: "user" },
  { key: "transfer", label: "Import and export", icon: "transfer" },
];

type Props = {
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  settings: Settings;
  onSaveSettings: (settings: Settings) => Promise<void>;
  onImported: () => void;
  onAccountChanged: () => void;
  onClose: () => void;
};

export function SettingsView({
  section,
  onSection,
  settings,
  onSaveSettings,
  onImported,
  onAccountChanged,
  onClose,
}: Props) {
  return (
    <div className="settings-screen">
      <header className="settings-head">
        <Button size="small" onClick={onClose}>
          <Icon name="back" size={16} />
          Back to vault
        </Button>
        <h1 className="settings-title">Settings</h1>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              className="settings-nav-item"
              aria-current={section === entry.key ? "page" : undefined}
              onClick={() => onSection(entry.key)}
            >
              <Icon name={entry.icon} />
              {entry.label}
            </button>
          ))}
        </nav>
        <div className="settings-body">
          {section === "security" && <SettingsPanel settings={settings} onSave={onSaveSettings} />}
          {section === "account" && <AccountPanel onChanged={onAccountChanged} />}
          {section === "transfer" && <ImpexPanel onImported={onImported} />}
        </div>
      </div>
    </div>
  );
}
