import { contextBridge, ipcRenderer } from 'electron';

const hubApi = Object.freeze({
  invoke: (op: string, payload: Record<string, unknown> = {}) =>
    ipcRenderer.invoke('hub:ipc-invoke', op, payload),
  pickAndAttachEvidence: () => ipcRenderer.invoke('hub:pick-and-attach-evidence'),
  openEvidenceExternal: (fileId: string) => ipcRenderer.invoke('hub:open-evidence-external', fileId),
  openExternalUrl: (url: string) => ipcRenderer.invoke('hub:open-external-url', url),
  saveBackupJson: (opts: { backup_passphrase?: string; allow_plaintext?: boolean; defaultName?: string }) =>
    ipcRenderer.invoke('hub:save-backup-json', opts),
  pickBackupJson: (opts?: { passphrase?: string; inspectOnly?: boolean }) =>
    ipcRenderer.invoke('hub:pick-backup-json', opts),
  restoreBackupToken: (opts: {
    fileToken: string;
    backup_passphrase?: string;
    ask_first_confirmed: boolean;
    migration_confirmed: boolean;
    preserve_dropped_notes?: boolean;
  }) => ipcRenderer.invoke('hub:restore-backup-token', opts),
  saveStorageZip: (opts?: { defaultName?: string }) => ipcRenderer.invoke('hub:save-storage-zip', opts),
  pickStorageZip: () => ipcRenderer.invoke('hub:pick-storage-zip'),
  pickStorageZipToken: () => ipcRenderer.invoke('hub:pick-storage-zip-token'),
  createAndRestoreProfile: (opts: {
    workspace_name: string;
    owner_name: string;
    passphrase: string;
    timezone?: string;
    week_start?: string;
    starter_preset?: string;
    backupFileToken: string;
    zipFileToken?: string;
    backup_passphrase?: string;
  }) => ipcRenderer.invoke('hub:create-and-restore-profile', opts),
  saveTextFile: (opts: {
    defaultName: string;
    content: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => ipcRenderer.invoke('hub:save-text-file', opts),
  pickTextFile: (opts?: {
    filters?: Array<{ name: string; extensions: string[] }>;
    encoding?: 'utf8' | 'hex';
  }) => ipcRenderer.invoke('hub:pick-text-file', opts),
  onVaultLocked: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('hub:vault-locked', handler);
    return () => ipcRenderer.removeListener('hub:vault-locked', handler);
  },
  onWriteFreezeChanged: (cb: (status: { active: boolean; reason?: string | null }) => void) => {
    const handler = (_e: unknown, status: { active: boolean; reason?: string | null }) => cb(status);
    ipcRenderer.on('hub:write-freeze-changed', handler);
    return () => ipcRenderer.removeListener('hub:write-freeze-changed', handler);
  },
  onBackupAskFirst: (cb: (info: { reason: string }) => void) => {
    const handler = (_e: unknown, info: { reason: string }) => cb(info);
    ipcRenderer.on('hub:backup-ask-first', handler);
    return () => ipcRenderer.removeListener('hub:backup-ask-first', handler);
  },
});

contextBridge.exposeInMainWorld('dailyCheckHub', hubApi);
