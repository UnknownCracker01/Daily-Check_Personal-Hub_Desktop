import type { IpcResult, WriteFreezeStatus } from '../types';

export interface DailyCheckBridge {
  invoke<T = unknown>(op: string, payload?: Record<string, unknown>): Promise<IpcResult<T>>;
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

export async function ipcInvoke<T = unknown>(
  op: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const bridge = testBridgeOverride ?? window.dailyCheckHub;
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
