import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type ItemType = "login" | "note" | "card" | "ssh_key" | "ssh_host";

/** A file attached to an item. The bytes stay in Rust; this is only what is shown. */
export type AttachmentRef = {
  id: string;
  file_name: string;
  /** Bytes in the file itself. */
  size: number;
  mime: string;
};

/** Where a file stands: waiting to upload, on the server too, or not on this device yet. */
export type AttachmentState = "pending_upload" | "synced" | "missing";

export type AttachmentInfo = AttachmentRef & { state: AttachmentState };

/**
 * Data every item carries besides its own fields. Missing means "not a favorite, no
 * folder, no files". Files change only through the attachment commands; whatever an
 * editor sends back for `attachments` is ignored. The same goes for `icon`: a small picture
 * of the site (a PNG data URL) that the browser extension saves with a login. Only shown.
 */
export type ItemMeta = {
  favorite?: boolean;
  folder_id?: string | null;
  attachments?: AttachmentRef[];
  icon?: string | null;
};

export type LoginItem = ItemMeta & {
  type: "login";
  schema_version?: number;
  name: string;
  username: string;
  password: string;
  urls: string[];
  notes: string;
  /** The one-time code secret or otpauth:// link. Empty or missing means none. */
  totp?: string;
};

export type NoteItem = ItemMeta & {
  type: "note";
  schema_version?: number;
  name: string;
  content: string;
};

/** Month is "01" to "12" and year four digits; both are empty when not set. */
export type CardItem = ItemMeta & {
  type: "card";
  schema_version?: number;
  name: string;
  cardholder_name: string;
  number: string;
  exp_month: string;
  exp_year: string;
  code: string;
  pin: string;
  notes: string;
};

export type SshKeyItem = ItemMeta & {
  type: "ssh_key";
  schema_version?: number;
  name: string;
  key_type: string;
  public_key: string;
  private_key: string;
  passphrase: string;
  notes: string;
};

export type SshAuth =
  | { method: "key"; key_item_id: string }
  | { method: "password"; login_item_id: string };

export type SshHostKey = {
  key_type: string;
  fingerprint: string;
  added_at: string;
};

export type SshHostItem = ItemMeta & {
  type: "ssh_host";
  schema_version?: number;
  name: string;
  hostname: string;
  port: number;
  username: string;
  auth: SshAuth;
  host_keys: SshHostKey[];
  notes: string;
};

/** Who asked to be filled. The page and app names come from Android, not from a web page. */
export type AutofillRequest = {
  caller_package: string;
  web_domain?: string | null;
  web_scheme?: string | null;
  cross_origin_frame: boolean;
};

export type AutofillAsker = {
  kind: "web" | "app";
  /** The domain or the package name. */
  label: string;
  /** The person must confirm before anything is filled. */
  caution: "insecure" | "cross_origin" | null;
};

export type AutofillCandidate = {
  id: string;
  name: string;
  username: string;
  icon: string | null;
  favorite: boolean;
  matched: "exact" | "domain" | null;
};

export type AutofillCandidates = {
  asker: AutofillAsker;
  matches: AutofillCandidate[];
  results: AutofillCandidate[];
};

export type AutofillSaveOffer = {
  asker: AutofillAsker;
  username: string;
  suggested_name: string;
  existing: AutofillCandidate[];
};

export type AutofillPending =
  | { kind: "none" }
  | { kind: "fill"; request: AutofillRequest }
  | { kind: "save"; offer: AutofillSaveOffer };

/** Why biometric unlock is on but cannot be used right now; the master password fixes each. */
export type DeviceUnlockDenied = "expired" | "restarted" | "too_many_failures";

export type DeviceUnlockStatus = {
  /** A strong fingerprint or face is enrolled on this phone. */
  supported: boolean;
  enabled: boolean;
  usable: boolean;
  denied: DeviceUnlockDenied | null;
};

export type DeviceUnlockOutcome = "unlocked" | "cancelled" | "failed" | "password_required" | "invalidated";

/** Whether the phone offers autofill, and whether MyVault is the service the person chose. */
export type AutofillStatus = { supported: boolean; enabled: boolean };

export type ItemPayload = LoginItem | NoteItem | CardItem | SshKeyItem | SshHostItem;

export type ItemIndexEntry = {
  id: string;
  item_type: ItemType;
  name: string;
  username: string | null;
  subtitle?: string | null;
  favorite?: boolean;
  folder_id?: string | null;
  /** A small picture of the site a login belongs to (a PNG data URL), if it has one. */
  icon?: string | null;
  /** A login's websites. */
  urls?: string[];
  /** The login has a one-time code to copy. */
  has_totp?: boolean;
  /** When this device first had the item. */
  created_at?: string;
  updated_at: string;
};

/** An item in the trash, with how long it stays there. */
export type TrashEntry = ItemIndexEntry & {
  /** Unix seconds. */
  trashed_at: number;
  days_left: number;
};

/** An SSH host that signs in with a login or key. */
export type HostRef = { id: string; name: string };

/** A login's current one-time code. The secret itself never leaves Rust. */
export type TotpCode = {
  code: string;
  /** Seconds each code lasts. */
  period: number;
  /** Seconds until the next code. */
  remaining_secs: number;
};

export type FolderEntry = {
  id: string;
  name: string;
};

export type VaultStatus = {
  exists: boolean;
  unlocked: boolean;
};

export type Settings = {
  auto_lock_secs: number;
  clipboard_clear_secs: number;
  auto_sync_secs: number;
  /** Look for a newer version at launch (desktop). */
  auto_update_check: boolean;
  /** Phone: lock after the app has been out of sight this long (0 = never). */
  background_lock_secs: number;
};

/** A newer version the signed release feed offers. */
export type UpdateInfo = {
  version: string;
  notes: string | null;
};

export type PasswordOptions = {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  digits: boolean;
  symbols: boolean;
};

export type SshKeySummary = {
  id: string;
  key_type: string;
  public_key: string;
};

export type SshHostKeyPrompt = {
  session_id: string;
  host: string;
  port: number;
  key_type: string;
  fingerprint: string;
};

export type SshOutputEvent = {
  session_id: string;
  data: string;
};

export type SshClosedEvent = {
  session_id: string;
  reason: string;
};

/** How long the server took to answer the latest check on an open session. Nothing secret. */
export type SshLatencyEvent = {
  session_id: string;
  millis: number;
};

/** Whether the account has a recovery key, and when it was made. Nothing secret. */
export type RecoveryStatus = {
  configured: boolean;
  created_at: string | null;
};

export type SyncStatus = {
  configured: boolean;
  server_url: string | null;
  email: string | null;
  device_id: string | null;
  /** Local changes not pushed yet. Signing out discards them. */
  pending_changes: number;
  /** Files saved on this device that the server does not have yet. Signing out discards them. */
  pending_uploads: number;
};

export type AccountConnectResult = {
  status: SyncStatus;
  created: boolean;
  verification_required: boolean;
};

export type PreloginResult = {
  exists: boolean;
};

export type SyncReport = {
  pushed: number;
  pulled: number;
  conflicts: number;
  /** Files that could not be uploaded this time (too big, account full, offline). Retried next sync. */
  attachments_blocked: number;
  /** Files that items refer to but this device does not have yet. */
  attachments_missing: number;
};

export type SyncDevice = {
  id: string;
  name: string;
  created_at: string;
  last_seen_at: string;
  revoked: boolean;
  ip_address?: string | null;
};

export type ImportSummary = {
  /** Items imported; folders are counted separately. */
  total: number;
  folders: number;
  logins: number;
  notes: number;
  cards: number;
  ssh_keys: number;
  ssh_hosts: number;
};

/** One thing wrong with a login. Other logins are named by item id; there is never a password. */
export type SecurityProblem =
  | { kind: "leaked" }
  | { kind: "reused"; same_as: string[] }
  | { kind: "weak"; why: "common" | "guessable" }
  | { kind: "weak"; why: "short"; length: number }
  | { kind: "http"; urls: string[] }
  | { kind: "code" };

export type SecurityCheck = {
  /** How many logins were looked at. */
  checked: number;
  /** By item id, the most serious problem first. Logins without a problem are left out. */
  problems: Record<string, SecurityProblem[]>;
  /** How many warnings the person ignores. */
  ignored: number;
  /** Null while the leak check is off. */
  leak_check: {
    /** When every password was last asked about, in Unix seconds. */
    checked_at: number | null;
    /** There are passwords the leak service has not been asked about lately. */
    due: boolean;
  } | null;
};

export function toMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

export const api = {
  vaultStatus: () => invoke<VaultStatus>("vault_status"),
  vaultUnlock: (password: string) => invoke<void>("vault_unlock", { password }),
  vaultLock: () => invoke<void>("vault_lock"),

  itemList: () => invoke<ItemIndexEntry[]>("item_list"),
  itemGet: (id: string) => invoke<ItemPayload>("item_get", { id }),
  itemSave: (id: string | null, payload: ItemPayload) =>
    invoke<string>("item_save", { id, payload }),
  /** Items that were deleted in the last 30 days. */
  trashList: () => invoke<TrashEntry[]>("trash_list"),
  itemTrash: (id: string) => invoke<void>("item_trash", { id }),
  itemRestore: (id: string) => invoke<void>("item_restore", { id }),
  itemDeleteForever: (id: string) => invoke<void>("item_delete_forever", { id }),
  /** Returns how many items were deleted. */
  trashEmpty: () => invoke<number>("trash_empty"),
  /** The SSH hosts that stop working without this login or key. */
  itemUsedBy: (id: string) => invoke<HostRef[]>("item_used_by", { id }),
  /** When each old password was replaced (Unix seconds), newest first. A date names its password below. */
  oldPasswordDates: (id: string) => invoke<number[]>("old_password_dates", { id }),
  oldPasswordReveal: (id: string, changedAt: number) =>
    invoke<string>("old_password_reveal", { id, changedAt }),
  oldPasswordCopy: (id: string, changedAt: number) => invoke<void>("old_password_copy", { id, changedAt }),
  oldPasswordsClear: (id: string) => invoke<void>("old_passwords_clear", { id }),
  /** Opens one of the login's own saved websites in the browser. */
  itemOpenWebsite: (id: string, index: number) => invoke<void>("item_open_website", { id, index }),
  /** Checks every login's password and websites on this device. */
  securityCheck: () => invoke<SecurityCheck>("security_check"),
  problemIgnore: (id: string, problem: SecurityProblem["kind"], ignored: boolean) =>
    invoke<void>("problem_ignore", { id, problem, ignored }),
  problemsShowAgain: () => invoke<void>("problems_show_again"),
  leakCheckSet: (on: boolean) => invoke<void>("leak_check_set", { on }),
  /** Asks the leak service about the passwords that are due, or about all of them. */
  leakCheckRun: (everything: boolean) => invoke<void>("leak_check_run", { everything }),
  itemSetFavorite: (id: string, favorite: boolean) =>
    invoke<void>("item_set_favorite", { id, favorite }),
  itemSetFolder: (id: string, folderId: string | null) =>
    invoke<void>("item_set_folder", { id, folderId }),
  folderList: () => invoke<FolderEntry[]>("folder_list"),
  /** Creates a folder, or renames the one with this id. Returns its id. */
  folderSave: (id: string | null, name: string) => invoke<string>("folder_save", { id, name }),
  /** Deletes a folder. Its items stay and move to "No folder". */
  folderDelete: (id: string) => invoke<void>("folder_delete", { id }),
  /** The current one-time code of a login; fails when it has no secret. */
  itemTotp: (id: string) => invoke<TotpCode>("item_totp", { id }),
  /** The item's files and whether each is on this device. */
  attachmentList: (itemId: string) => invoke<AttachmentInfo[]>("attachment_list", { itemId }),
  /** Opens a native file picker and attaches the choice; null if it was cancelled. */
  attachmentAdd: (itemId: string) => invoke<AttachmentRef | null>("attachment_add", { itemId }),
  /** Opens a native save dialog and writes the file there; false if it was cancelled. */
  attachmentSaveAs: (itemId: string, attachmentId: string) =>
    invoke<boolean>("attachment_save_as", { itemId, attachmentId }),
  attachmentRemove: (itemId: string, attachmentId: string) =>
    invoke<void>("attachment_remove", { itemId, attachmentId }),
  itemCopyField: (id: string, field: string) =>
    invoke<void>("item_copy_field", { id, field }),

  generatePassword: (options: PasswordOptions) =>
    invoke<string>("generator_generate", { options }),
  /** Copies a generated password through Rust; the clipboard clears on the usual timer. */
  generatorCopy: (text: string) => invoke<void>("generator_copy", { text }),
  deviceUnlockStatus: () => invoke<DeviceUnlockStatus>("device_unlock_status"),
  /** Turns on biometric unlock after the person authenticates. The vault must be unlocked. */
  deviceUnlockEnable: () => invoke<"enabled" | "cancelled">("device_unlock_enable"),
  deviceUnlockDisable: () => invoke<void>("device_unlock_disable"),
  /** Shows the biometric prompt and, if it passes, opens the vault. */
  deviceUnlockUnlock: () => invoke<DeviceUnlockOutcome>("device_unlock_unlock"),
  autofillStatus: () => invoke<AutofillStatus>("autofill_status"),
  autofillOpenSettings: () => invoke<void>("autofill_open_settings"),
  /** What autofill is waiting for: a login to pick, a login to save, or nothing. */
  autofillPending: () => invoke<AutofillPending>("autofill_pending"),
  autofillCandidates: (request: AutofillRequest, query: string | null) =>
    invoke<AutofillCandidates>("autofill_candidates", { request, query }),
  /** Fills the login into the app that asked. The password goes from Rust to Android, not here. */
  autofillFill: (request: AutofillRequest, id: string, confirmed: boolean) =>
    invoke<void>("autofill_fill", { request, id, confirmed }),
  autofillRememberApp: (request: AutofillRequest, id: string) =>
    invoke<void>("autofill_remember_app", { request, id }),
  autofillSaveConfirm: (name: string, updateId: string | null) =>
    invoke<void>("autofill_save_confirm", { name, updateId }),
  autofillCancel: () => invoke<void>("autofill_cancel"),

  sshKeyGenerate: (name: string, keyType: string) =>
    invoke<SshKeySummary>("ssh_key_generate", { name, keyType }),
  sshKeyImport: (name: string, privateKey: string, passphrase: string) =>
    invoke<SshKeySummary>("ssh_key_import", { name, privateKey, passphrase }),
  sshConnect: (hostItemId: string, cols?: number, rows?: number) =>
    invoke<string>("ssh_connect", { hostItemId, cols, rows }),
  sshRespondHostkey: (sessionId: string, accept: boolean, remember: boolean) =>
    invoke<void>("ssh_respond_hostkey", { sessionId, accept, remember }),
  terminalWrite: (sessionId: string, data: string) =>
    invoke<void>("terminal_write", { sessionId, data }),
  terminalResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("terminal_resize", { sessionId, cols, rows }),
  terminalDisconnect: (sessionId: string) =>
    invoke<void>("terminal_disconnect", { sessionId }),

  settingsGet: () => invoke<Settings>("settings_get"),
  settingsSet: (settings: Settings) => invoke<void>("settings_set", { settings }),

  appVersion: () => invoke<{ name: string; version: string }>("app_info").then((info) => info.version),
  /** Asks the release feed for a newer version; null when this one is current. */
  updateCheck: () => invoke<UpdateInfo | null>("update_check"),
  /** Downloads, verifies and installs the newer version, then restarts locked. */
  updateInstall: () => invoke<void>("update_install"),

  syncStatus: () => invoke<SyncStatus>("sync_status"),
  accountConnect: (
    email: string,
    password: string,
    verificationToken?: string,
    passwordHint?: string,
  ) =>
    invoke<AccountConnectResult>("account_connect", {
      email,
      password,
      verificationToken,
      passwordHint,
    }),
  accountRequestVerification: (email: string) =>
    invoke<void>("account_request_verification", { email }),
  accountPrelogin: (email: string) =>
    invoke<PreloginResult>("account_prelogin", { email }),
  accountVerifyOtp: (email: string, token: string) =>
    invoke<void>("account_verify_otp", { email, token }),
  accountRequestHint: (email: string) =>
    invoke<void>("account_request_hint", { email }),
  accountChangePassword: (currentPassword: string, newPassword: string) =>
    invoke<void>("account_change_password", { currentPassword, newPassword }),
  recoveryStatus: () => invoke<RecoveryStatus>("recovery_status"),
  /** Checks the master password and returns a new recovery key, to be shown once. */
  recoveryKeyCreate: (currentPassword: string) =>
    invoke<string>("recovery_key_create", { currentPassword }),
  /** Opens a save dialog and writes the kit PDF from Rust. False if the dialog was closed. */
  recoveryKitSave: () => invoke<boolean>("recovery_kit_save"),
  /** Makes the key shown last the account's recovery key. */
  recoveryKeyActivate: () => invoke<void>("recovery_key_activate"),
  /** Forgets a key that was shown but not activated. */
  recoveryKeyDiscard: () => invoke<void>("recovery_key_discard"),
  /**
   * Checks a recovery key with the server, signed out. The key is held in Rust, never here
   * again: the next step only needs the new password.
   */
  recoveryCheck: (email: string, recoveryKey: string) =>
    invoke<void>("recovery_check", { email, recoveryKey }),
  /** Sets the new master password, opens the vault and returns the new recovery key. */
  recoveryComplete: (newPassword: string) =>
    invoke<string>("recovery_complete", { newPassword }),
  /** Forgets a recovery key that was checked, for when the person backs out. */
  recoveryCancel: () => invoke<void>("recovery_cancel"),
  accountLogout: () => invoke<void>("account_logout"),
  /** Deletes the account on the server for good, then this device's copy of the vault. */
  accountDelete: (password: string) => invoke<void>("account_delete", { password }),
  syncNow: () => invoke<SyncReport>("sync_now"),
  syncDevices: () => invoke<SyncDevice[]>("sync_devices"),
  syncRevokeDevice: (deviceId: string) => invoke<void>("sync_revoke_device", { deviceId }),

  vaultExportEncrypted: (passphrase: string) =>
    invoke<string>("vault_export_encrypted", { passphrase }),
  vaultExportCsv: () => invoke<string>("vault_export_csv"),
  /** Android: writes the backup where the person chooses. False if they closed the dialog. */
  vaultExportEncryptedSave: (passphrase: string, fileName: string) =>
    invoke<boolean>("vault_export_encrypted_save", { passphrase, fileName }),
  /** Android: as above, for the plaintext CSV. */
  vaultExportCsvSave: (fileName: string) => invoke<boolean>("vault_export_csv_save", { fileName }),
  vaultImport: (
    format: "myvault" | "bitwarden" | "1password",
    content: string,
    passphrase?: string,
  ) => invoke<ImportSummary>("vault_import", { format, content, passphrase }),
};

/** Why the vault locked on its own: the idle timer, the app out of sight, or the screen off. */
export type LockCause = "idle" | "background" | "screen_off";

export function onVaultLocked(handler: (cause: LockCause) => void): Promise<UnlistenFn> {
  return listen<LockCause | null>("vault-locked", (event) => handler(event.payload ?? "idle"));
}

export function onVaultLoggedOut(
  handler: (email: string | null) => void,
): Promise<UnlistenFn> {
  return listen<string | null>("vault-logged-out", (event) => handler(event.payload));
}

export function onSyncCompleted(handler: (report: SyncReport) => void): Promise<UnlistenFn> {
  return listen<SyncReport>("sync-completed", (event) => handler(event.payload));
}

export function onSyncFailed(handler: (message: string) => void): Promise<UnlistenFn> {
  return listen<string>("sync-failed", (event) => handler(event.payload));
}

export function onMenu(handler: (action: string) => void): Promise<UnlistenFn> {
  return listen<string>("menu", (event) => handler(event.payload));
}

export function onSshOutput(handler: (payload: SshOutputEvent) => void): Promise<UnlistenFn> {
  return listen<SshOutputEvent>("ssh-output", (event) => handler(event.payload));
}

/** The shell is open: the host key checked out and sign-in succeeded. */
export function onSshConnected(handler: (payload: { session_id: string }) => void): Promise<UnlistenFn> {
  return listen<{ session_id: string }>("ssh-connected", (event) => handler(event.payload));
}

export function onSshClosed(handler: (payload: SshClosedEvent) => void): Promise<UnlistenFn> {
  return listen<SshClosedEvent>("ssh-closed", (event) => handler(event.payload));
}

/** The core checks an open session every few seconds and reports the round trip. */
export function onSshLatency(handler: (payload: SshLatencyEvent) => void): Promise<UnlistenFn> {
  return listen<SshLatencyEvent>("ssh-latency", (event) => handler(event.payload));
}

export function onSshHostKeyUnknown(
  handler: (payload: SshHostKeyPrompt) => void,
): Promise<UnlistenFn> {
  return listen<SshHostKeyPrompt>("ssh-hostkey-unknown", (event) => handler(event.payload));
}

export function onSshHostKeyMismatch(
  handler: (payload: SshHostKeyPrompt) => void,
): Promise<UnlistenFn> {
  return listen<SshHostKeyPrompt>("ssh-hostkey-mismatch", (event) => handler(event.payload));
}
