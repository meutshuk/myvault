import { vi } from "vitest";

export const fakeApi = {
  vaultStatus: vi.fn(),
  vaultCreate: vi.fn(),
  vaultUnlock: vi.fn(),
  vaultLock: vi.fn(),
  itemList: vi.fn(),
  itemGet: vi.fn(),
  itemSave: vi.fn(),
  trashList: vi.fn(),
  itemTrash: vi.fn(),
  itemRestore: vi.fn(),
  itemDeleteForever: vi.fn(),
  trashEmpty: vi.fn(),
  itemUsedBy: vi.fn(),
  oldPasswordDates: vi.fn(),
  oldPasswordReveal: vi.fn(),
  oldPasswordCopy: vi.fn(),
  oldPasswordsClear: vi.fn(),
  itemOpenWebsite: vi.fn(),
  securityCheck: vi.fn(),
  problemIgnore: vi.fn(),
  problemsShowAgain: vi.fn(),
  leakCheckSet: vi.fn(),
  leakCheckRun: vi.fn(),
  itemSetFavorite: vi.fn(),
  itemSetFolder: vi.fn(),
  folderList: vi.fn(),
  folderSave: vi.fn(),
  folderDelete: vi.fn(),
  itemCopyField: vi.fn(),
  itemTotp: vi.fn(),
  accountChangePassword: vi.fn(),
  recoveryStatus: vi.fn(),
  recoveryKeyCreate: vi.fn(),
  recoveryKitSave: vi.fn(),
  recoveryKeyActivate: vi.fn(),
  recoveryKeyDiscard: vi.fn(),
  recoveryCheck: vi.fn(),
  recoveryComplete: vi.fn(),
  recoveryCancel: vi.fn(),
  attachmentList: vi.fn(),
  attachmentAdd: vi.fn(),
  attachmentSaveAs: vi.fn(),
  attachmentRemove: vi.fn(),
  generatePassword: vi.fn(),
  sshKeyGenerate: vi.fn(),
  sshKeyImport: vi.fn(),
  sshConnect: vi.fn(),
  sshRespondHostkey: vi.fn(),
  terminalWrite: vi.fn(),
  terminalResize: vi.fn(),
  terminalDisconnect: vi.fn(),
  settingsGet: vi.fn(),
  settingsSet: vi.fn(),
  appVersion: vi.fn(),
  updateCheck: vi.fn(),
  updateInstall: vi.fn(),
  syncStatus: vi.fn(),
  accountConnect: vi.fn(),
  accountRequestVerification: vi.fn(),
  accountPrelogin: vi.fn(),
  accountVerifyOtp: vi.fn(),
  accountRequestHint: vi.fn(),
  accountLogout: vi.fn(),
  accountDelete: vi.fn(),
  syncNow: vi.fn().mockResolvedValue({ pushed: 0, pulled: 0, conflicts: 0, attachments_blocked: 0, attachments_missing: 0 }),
  syncDevices: vi.fn(),
  syncRevokeDevice: vi.fn(),
  vaultExportEncrypted: vi.fn(),
  vaultExportCsv: vi.fn(),
  vaultExportEncryptedSave: vi.fn(),
  vaultExportCsvSave: vi.fn(),
  generatorCopy: vi.fn(),
  autofillStatus: vi.fn(),
  autofillPending: vi.fn(),
  autofillCandidates: vi.fn(),
  autofillFill: vi.fn(),
  autofillRememberApp: vi.fn(),
  autofillSaveConfirm: vi.fn(),
  autofillCancel: vi.fn(),
  deviceUnlockStatus: vi.fn(),
  deviceUnlockEnable: vi.fn(),
  deviceUnlockDisable: vi.fn(),
  deviceUnlockUnlock: vi.fn(),
  autofillOpenSettings: vi.fn(),
  vaultImport: vi.fn(),
};

export const unconfiguredSync = {
  configured: false,
  server_url: null,
  email: null,
  device_id: null,
  pending_changes: 0,
  pending_uploads: 0,
};

export function resetFakeApi() {
  for (const method of Object.values(fakeApi)) {
    method.mockReset();
  }
  fakeApi.syncNow.mockResolvedValue({ pushed: 0, pulled: 0, conflicts: 0, attachments_blocked: 0, attachments_missing: 0 });
  fakeApi.syncStatus.mockResolvedValue(unconfiguredSync);
  fakeApi.syncDevices.mockResolvedValue([]);
  fakeApi.folderList.mockResolvedValue([]);
  fakeApi.trashList.mockResolvedValue([]);
  fakeApi.itemUsedBy.mockResolvedValue([]);
  fakeApi.oldPasswordDates.mockResolvedValue([]);
  fakeApi.securityCheck.mockResolvedValue({ checked: 0, problems: {}, ignored: 0, leak_check: null });
  fakeApi.problemIgnore.mockResolvedValue(undefined);
  fakeApi.problemsShowAgain.mockResolvedValue(undefined);
  fakeApi.leakCheckSet.mockResolvedValue(undefined);
  fakeApi.leakCheckRun.mockResolvedValue(undefined);
  fakeApi.itemCopyField.mockResolvedValue(undefined);
  fakeApi.recoveryStatus.mockResolvedValue({ configured: false, created_at: null });
  fakeApi.attachmentList.mockResolvedValue([]);
  fakeApi.autofillStatus.mockResolvedValue({ supported: true, enabled: false });
  fakeApi.autofillPending.mockResolvedValue({ kind: "none" });
  fakeApi.deviceUnlockStatus.mockResolvedValue({ supported: false, enabled: false, usable: false, denied: null });
  fakeApi.settingsSet.mockResolvedValue(undefined);
  fakeApi.settingsGet.mockResolvedValue({
    auto_lock_secs: 300,
    clipboard_clear_secs: 45,
    auto_sync_secs: 60,
    auto_update_check: true,
    background_lock_secs: 60,
  });
  fakeApi.appVersion.mockResolvedValue("0.1.0");
  fakeApi.updateCheck.mockResolvedValue(null);
  fakeApi.updateInstall.mockResolvedValue(undefined);
}
