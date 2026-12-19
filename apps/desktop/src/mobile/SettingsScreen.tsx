import { Button } from "../components/Button";
import { Icon, type IconName } from "../components/Icon";
import { ImpexPanel } from "../features/impex/ImpexPanel";
import { SettingsPanel } from "../features/settings/SettingsPanel";
import { AccountPanel } from "../features/sync/AccountPanel";
import type { Settings } from "../lib/ipc";
import { AutofillCard } from "./AutofillCard";
import { BiometricCard } from "./BiometricCard";
import type { SettingsSection } from "./navigation";
import "../features/settings/settings.css";

const ROWS: { key: SettingsSection; label: string; hint: string; icon: IconName }[] = [
  { key: "security", label: "Security", hint: "Auto-lock, clipboard, recovery kit, master password", icon: "lock" },
  { key: "account", label: "Account and devices", hint: "Sync, devices, sign out", icon: "user" },
  { key: "transfer", label: "Import and export", hint: "Bring items in, or make a backup", icon: "transfer" },
];

type Props = {
  /** The open sub-screen, or null for the list. */
  section: SettingsSection | null;
  settings: Settings | null;
  onOpen: (section: SettingsSection) => void;
  onSaveSettings: (settings: Settings) => Promise<void>;
  onImported: () => void;
  onAccountChanged: () => void;
  onLock: () => void;
};

/** The settings tab: autofill, three sections that reuse the desktop panels, and Lock. */
export function SettingsScreen({
  section,
  settings,
  onOpen,
  onSaveSettings,
  onImported,
  onAccountChanged,
  onLock,
}: Props) {
  if (section === "security") {
    return (
      <div className="m-pane m-embed">
        <BiometricCard />
        {settings ? <SettingsPanel settings={settings} onSave={onSaveSettings} /> : <p className="muted">Loading…</p>}
      </div>
    );
  }
  if (section === "account") {
    return (
      <div className="m-pane m-embed">
        <AccountPanel onChanged={onAccountChanged} />
      </div>
    );
  }
  if (section === "transfer") {
    return (
      <div className="m-pane m-embed">
        <ImpexPanel onImported={onImported} />
      </div>
    );
  }
  return (
    <div className="m-pane m-settings">
      <AutofillCard />
      <nav className="m-settings-list" aria-label="Settings sections">
        {ROWS.map((row) => (
          <button key={row.key} type="button" className="m-settings-row" onClick={() => onOpen(row.key)}>
            <Icon name={row.icon} size={22} />
            <span className="m-settings-text">
              <span className="m-settings-label">{row.label}</span>
              <span className="m-settings-hint">{row.hint}</span>
            </span>
            <Icon name="chevronRight" size={20} />
          </button>
        ))}
      </nav>
      <Button variant="tonal" onClick={onLock}>
        <Icon name="lock" size={18} /> Lock vault
      </Button>
    </div>
  );
}
