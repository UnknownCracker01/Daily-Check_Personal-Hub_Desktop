import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FramedIpcBridge, TRUSTED_APP_ORIGIN } from '../../Wrap/src/ipcBridge';

const targetDir = process.env.CARGO_TARGET_DIR ?? path.join(process.cwd(), 'target');
const ext = process.platform === 'win32' ? '.exe' : '';
const releaseBin = path.join(targetDir, 'release', `daily-check-backend${ext}`);
const debugBin = path.join(targetDir, 'debug', `daily-check-backend${ext}`);
const backendBin = fs.existsSync(releaseBin) ? releaseBin : fs.existsSync(debugBin) ? debugBin : '';

describe('Electron FramedIpcBridge <-> Real Rust daily-check-backend E2E', () => {
  it.skipIf(!backendBin)('strips RAM session token from renderer responses and completes full CRUD + Lock cycle', async () => {
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-ipc-e2e-'));
    const bridge = new FramedIpcBridge(backendBin, wsDir);
    bridge.start();
    try {
      const status = await bridge.invoke<{ initialized: boolean; unlocked: boolean }>('vault.status');
      expect(status.ok).toBe(true);
      expect(status.data?.initialized).toBe(false);

      const created = await bridge.invoke<{ recovery_key_once: string }>('vault.create', {
        workspace_name: 'IPC Integration Hub',
        owner_name: 'Verifier',
        passphrase: 'integration-strong-passphrase',
        starter_preset: 'OfficeWorker',
      });
      expect(created.ok).toBe(true);
      // Session token must be stripped before reaching renderer
      expect(created.issued_session_token).toBeUndefined();
      expect(bridge.hasSessionToken()).toBe(true);

      const task = await bridge.invoke<{ id: string }>('tasks.create', {
        task_name: 'Verify anonymous pipe transport',
      });
      expect(task.ok).toBe(true);

      const locked = await bridge.invoke('vault.lock', {}, { origin: TRUSTED_APP_ORIGIN, isMainFrame: true });
      expect(locked.ok).toBe(true);
      expect(bridge.hasSessionToken()).toBe(false);

      const afterLock = await bridge.invoke('tasks.list');
      expect(afterLock.ok).toBe(false);
      expect(afterLock.error?.code).toBe('VAULT_LOCKED');
    } finally {
      bridge.stop();
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  }, 30_000);
});
