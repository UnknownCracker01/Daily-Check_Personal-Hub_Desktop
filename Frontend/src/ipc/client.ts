import type { EvidenceFileMeta, IpcResult, MigrationPreview, StorageLinkStatus, WriteFreezeStatus } from '../types';

export interface DialogFileResult {
  ok: boolean;
  canceled?: boolean;
  filename?: string;
  content?: string;
  error?: string;
}

export interface BackupPickResult extends IpcResult<MigrationPreview & { storage_status?: StorageLinkStatus }> {
  canceled?: boolean;
  filename?: string;
  _fileToken?: string;
}

export interface DailyCheckBridge {
  invoke<T = unknown>(op: string, payload?: Record<string, unknown>): Promise<IpcResult<T>>;
  pickAndAttachEvidence?: () => Promise<IpcResult<EvidenceFileMeta> & { canceled?: boolean }>;
  openEvidenceExternal?: (fileId: string) => Promise<IpcResult<{ opened: boolean }>>;
  openExternalUrl?: (url: string) => Promise<{ ok: boolean; error?: string }>;
  saveBackupJson?: (opts: {
    backup_passphrase?: string;
    allow_plaintext?: boolean;
    defaultName?: string;
  }) => Promise<IpcResult<{ encrypted: boolean; saved_filename?: string; storage_status?: StorageLinkStatus }> & { canceled?: boolean }>;
  pickBackupJson?: (opts?: { passphrase?: string; inspectOnly?: boolean }) => Promise<BackupPickResult>;
  restoreBackupToken?: (opts: {
    fileToken: string;
    backup_passphrase?: string;
    ask_first_confirmed: boolean;
    migration_confirmed: boolean;
    preserve_dropped_notes?: boolean;
  }) => Promise<IpcResult<{ restored_records: number; restored_tables: number; storage_status?: StorageLinkStatus }>>;
  saveStorageZip?: (opts?: {
    defaultName?: string;
  }) => Promise<IpcResult<{ exported_files: number; total_bytes: number; saved_filename?: string; link_status: StorageLinkStatus }> & { canceled?: boolean }>;
  pickStorageZip?: () => Promise<IpcResult<{ imported_files: number; total_bytes: number; link_status: StorageLinkStatus }> & { canceled?: boolean; filename?: string }>;
  pickStorageZipToken?: () => Promise<{ ok: boolean; canceled?: boolean; filename?: string; _zipToken?: string }>;
  createAndRestoreProfile?: (opts: {
    workspace_name: string;
    owner_name: string;
    passphrase: string;
    timezone?: string;
    week_start?: string;
    starter_preset?: string;
    backupFileToken: string;
    zipFileToken?: string;
    backup_passphrase?: string;
  }) => Promise<IpcResult<{
    workspace_id: string;
    workspace_name: string;
    owner_name: string;
    recovery_key_once: string;
    restored_records: number;
    imported_storage_files: number;
    storage_status?: StorageLinkStatus;
  }>>;
  saveTextFile?: (opts: {
    defaultName: string;
    content: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<DialogFileResult>;
  pickTextFile?: (opts?: {
    filters?: Array<{ name: string; extensions: string[] }>;
    encoding?: 'utf8' | 'hex';
  }) => Promise<DialogFileResult>;
  onVaultLocked?: (cb: () => void) => () => void;
  onWriteFreezeChanged?: (cb: (status: WriteFreezeStatus) => void) => () => void;
  onBackupAskFirst?: (cb: (info: { reason: string }) => void) => () => void;
}

declare global {
  interface Window {
    dailyCheckHub?: DailyCheckBridge;
  }
}

let testBridgeOverride: DailyCheckBridge | null = null;

export function setTestIpcBridge(bridge: DailyCheckBridge | null) {
  testBridgeOverride = bridge;
}

export function getBridge(): DailyCheckBridge | undefined {
  return testBridgeOverride ?? window.dailyCheckHub;
}

export async function ipcInvoke<T = unknown>(
  op: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const bridge = getBridge();
  if (!bridge) {
    throw {
      code: 'IPC_UNAVAILABLE',
      message: 'Desktop IPC bridge is not available in this window.',
      remediation: 'Launch Daily Check — Personal Hub through the Electron desktop app.',
    };
  }
  const resp = await bridge.invoke<T>(op, payload);
  if (!resp.ok) {
    throw resp.error ?? {
      code: 'INTERNAL_ERROR',
      message: 'The requested action could not be completed.',
      remediation: 'Please try again.',
    };
  }
  return resp.data as T;
}
