import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  protocol,
  session,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { AutoBackupScheduler } from './autoBackupScheduler';
import { AutoLockManager } from './autoLock';
import { FramedIpcBridge, TRUSTED_APP_ORIGIN } from './ipcBridge';
import { mimeTypeForPath, resolveSafeAssetPath, STRICT_CSP } from './protocol';
import { markBootHealthy, recordBootAttempt } from './recoverySlots';

export const HARDENED_WEB_PREFERENCES = Object.freeze({
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webviewTag: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
});

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: false,
      corsEnabled: false,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let bridge: FramedIpcBridge | null = null;
let autoLock: AutoLockManager | null = null;
let backupScheduler: AutoBackupScheduler | null = null;

function resolveBackendBin(): string {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const binDir = path.resolve(__dirname, '..', 'bin');
  return path.join(binDir, `daily-check-backend${ext}`);
}

function resolvePluginWorkerBin(): string {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const binDir = path.resolve(__dirname, '..', 'bin');
  return path.join(binDir, `daily-check-plugin-worker${ext}`);
}

function lockWorkspace(): void {
  if (bridge) {
    bridge.invoke('vault.lock', {}, { origin: TRUSTED_APP_ORIGIN, isMainFrame: true }).catch(() => {});
    bridge.zeroSessionToken();
  }
  mainWindow?.webContents.send('hub:vault-locked');
}

function createWindow(): void {
  const distRoot = path.resolve(__dirname, '..', '..', 'Frontend', 'dist');
  const preloadPath = path.resolve(__dirname, 'preload.js');

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 820,
    minHeight: 620,
    title: 'Daily Check — Personal Hub',
    webPreferences: {
      ...HARDENED_WEB_PREFERENCES,
      preload: preloadPath,
    },
  });

  // Deny popups and external navigations
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${TRUSTED_APP_ORIGIN}/`)) {
      event.preventDefault();
    }
  });

  // Deny all browser permission requests (camera, mic, geolocation, etc.)
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => {
    callback(false);
  });

  // Register custom app://hub protocol with strict CSP & path-traversal refusal
  protocol.handle('app', (request) => {
    const filePath = resolveSafeAssetPath(distRoot, request.url);
    if (!filePath) {
      return new Response('Forbidden or Not Found', { status: 404 });
    }
    const content = fs.readFileSync(filePath);
    return new Response(content, {
      status: 200,
      headers: {
        'Content-Type': mimeTypeForPath(filePath),
        'Content-Security-Policy': STRICT_CSP,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      },
    });
  });

  mainWindow.loadURL(`${TRUSTED_APP_ORIGIN}/index.html`).catch(() => {});
}

if (app) {
  app.whenReady().then(() => {
    const dataDir = path.join(app.getPath('userData'), 'workspace');
    recordBootAttempt(dataDir);

    bridge = new FramedIpcBridge(resolveBackendBin(), dataDir, resolvePluginWorkerBin());
    bridge.start();

    ipcMain.handle('hub:ipc-invoke', async (event, op: string, payload: Record<string, unknown> = {}) => {
      const senderFrame = event.senderFrame;
      const isMainFrame = senderFrame === event.sender.mainFrame;
      let origin = '';
      try {
        origin = new URL(senderFrame?.url ?? '').origin;
      } catch {
        origin = '';
      }
      if (op === 'backup.export' || op === 'backup.restore') {
        mainWindow?.webContents.send('hub:write-freeze-changed', {
          active: true,
          reason: op === 'backup.export' ? 'Exporting workspace backup' : 'Restoring workspace backup',
        });
      }
      try {
        return await bridge!.invoke(op, payload, { origin, isMainFrame });
      } finally {
        if (op === 'backup.export' || op === 'backup.restore') {
          mainWindow?.webContents.send('hub:write-freeze-changed', { active: false });
        }
      }
    });

    createWindow();
    markBootHealthy(dataDir);

    autoLock = new AutoLockManager(() => lockWorkspace());
    autoLock.start();

    backupScheduler = new AutoBackupScheduler((reason) => {
      mainWindow?.webContents.send('hub:backup-ask-first', { reason });
    });
    backupScheduler.start(null, 7);

    globalShortcut.register('CommandOrControl+Shift+L', () => lockWorkspace());
  });

  app.on('window-all-closed', () => {
    autoLock?.stop();
    backupScheduler?.stop();
    bridge?.stop();
    globalShortcut.unregisterAll();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
