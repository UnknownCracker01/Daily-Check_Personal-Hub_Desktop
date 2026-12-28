import { contextBridge, ipcRenderer } from 'electron';

const hubApi = Object.freeze({
  invoke: (op: string, payload: Record<string, unknown> = {}) =>
    ipcRenderer.invoke('hub:ipc-invoke', op, payload),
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
