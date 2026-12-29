import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  protocol,
  session,
  shell,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { AutoBackupScheduler } from './autoBackupScheduler';
import { AutoLockManager } from './autoLock';
import { extractOrigin, FramedIpcBridge, TRUSTED_APP_ORIGIN } from './ipcBridge';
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

const EVIDENCE_EXTENSIONS = ['pdf', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'webp', 'txt', 'md'];
const WRITE_FREEZE_OPS = new Set([
  'backup.export',
  'backup.restore',
  'storage.export_zip',
  'storage.import_zip',
  'vault.restore_from_backup',
  'vault.create_and_restore',
]);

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

function assertTrustedSender(event: Electron.IpcMainInvokeEvent): { origin: string; isMainFrame: boolean } {
  const senderFrame = event.senderFrame;
  const isMainFrame = senderFrame === event.sender.mainFrame;
  const origin = extractOrigin(senderFrame?.url ?? '');
  if (!isMainFrame || origin !== TRUSTED_APP_ORIGIN) {
    throw new Error('Blocked untrusted IPC caller.');
  }
  return { origin, isMainFrame };
}

function resolveBinDir(): string {
  if (app?.isPackaged && process.resourcesPath) {
    const packagedBin = path.join(process.resourcesPath, 'bin');
    if (fs.existsSync(packagedBin)) {
      return packagedBin;
    }
  }
  return path.resolve(__dirname, '..', 'bin');
}

function resolveBackendBin(): string {
  const ext = process.platform === 'win32' ? '.exe' : '';
  return path.join(resolveBinDir(), `daily-check-backend${ext}`);
}

function resolvePluginWorkerBin(): string {
  const ext = process.platform === 'win32' ? '.exe' : '';
  return path.join(resolveBinDir(), `daily-check-plugin-worker${ext}`);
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

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${TRUSTED_APP_ORIGIN}/`)) {
      event.preventDefault();
    }
  });

  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => {
    callback(false);
  });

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

    const desktopRoot = path.resolve(__dirname, '..', '..');
    const backendCwd =
      !app.isPackaged && !desktopRoot.includes('.asar') && fs.existsSync(path.join(desktopRoot, 'Custom'))
        ? desktopRoot
        : process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, 'Settings'))
          ? process.resourcesPath
          : undefined;
    bridge = new FramedIpcBridge(resolveBackendBin(), dataDir, resolvePluginWorkerBin(), backendCwd);
    bridge.start();

    ipcMain.handle('hub:ipc-invoke', async (event, op: string, payload: Record<string, unknown> = {}) => {
      const meta = {
        origin: extractOrigin(event.senderFrame?.url ?? ''),
        isMainFrame: event.senderFrame === event.sender.mainFrame,
      };
      if (WRITE_FREEZE_OPS.has(op)) {
        mainWindow?.webContents.send('hub:write-freeze-changed', {
          active: true,
          reason: op.includes('storage')
            ? 'Syncing Evidence Storage ZIP archive'
            : op.includes('export')
              ? 'Exporting workspace backup'
              : 'Restoring workspace backup',
        });
      }
      try {
        return await bridge!.invoke(op, payload, meta);
      } finally {
        if (WRITE_FREEZE_OPS.has(op)) {
          mainWindow?.webContents.send('hub:write-freeze-changed', { active: false });
        }
      }
    });

    // Hardened native OS file dialogs — ZERO raw fs APIs exposed to Renderer
    ipcMain.handle('hub:pick-and-attach-evidence', async (event) => {
      const meta = assertTrustedSender(event);
      const res = await dialog.showOpenDialog(mainWindow!, {
        title: 'Attach Local Evidence File',
        properties: ['openFile'],
        filters: [
          { name: 'Supported Evidence Files', extensions: EVIDENCE_EXTENSIONS },
        ],
      });
      if (res.canceled || !res.filePaths[0]) {
        return { ok: true, canceled: true };
      }
      return bridge!.invoke('storage.attach_file', { source_path: res.filePaths[0] }, meta);
    });

    ipcMain.handle('hub:open-evidence-external', async (event, fileId: string) => {
      const meta = assertTrustedSender(event);
      const resolved = await bridge!.invoke<{ path: string }>(
        'storage.resolve_open_path',
        { file_id: String(fileId ?? '') },
        meta,
      );
      if (!resolved.ok || !resolved.data?.path) {
        return resolved;
      }
      const errMsg = await shell.openPath(resolved.data.path);
      if (errMsg) {
        return {
          id: 'open-evidence',
          ok: false,
          error: {
            code: 'INVALID_PATH',
            message: `Could not open evidence file: ${errMsg}`,
            remediation: 'Verify a default application is installed for this file type.',
          },
        };
      }
      return { id: 'open-evidence', ok: true, data: { opened: true } };
    });

    ipcMain.handle('hub:open-external-url', async (event, rawUrl: string) => {
      assertTrustedSender(event);
      try {
        const parsed = new URL(String(rawUrl ?? '').trim());
        if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
          return { ok: false, error: 'Only http:// and https:// URLs without embedded credentials may be opened.' };
        }
        await shell.openExternal(parsed.toString());
        return { ok: true };
      } catch {
        return { ok: false, error: 'Invalid external URL.' };
      }
    });

    ipcMain.handle('hub:save-backup-json', async (event, opts: {
      backup_passphrase?: string;
      allow_plaintext?: boolean;
      defaultName?: string;
    }) => {
      const meta = assertTrustedSender(event);
      const save = await dialog.showSaveDialog(mainWindow!, {
        title: 'Export Database Backup (.json)',
        defaultPath: opts?.defaultName ?? `daily-check-backup-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      });
      if (save.canceled || !save.filePath) {
        return { ok: true, canceled: true };
      }
      mainWindow?.webContents.send('hub:write-freeze-changed', {
        active: true,
        reason: 'Exporting database JSON backup',
      });
      try {
        const resp = await bridge!.invoke<Record<string, unknown>>(
          'backup.export',
          {
            ask_first_confirmed: true,
            backup_passphrase: opts?.backup_passphrase || undefined,
            allow_plaintext: Boolean(opts?.allow_plaintext),
            dest_path: save.filePath,
          },
          meta,
        );
        if (resp.ok && resp.data) {
          // Strip huge inline JSON payload before returning metadata to renderer
          const { payload_json: _ignored, ...rest } = resp.data;
          return { ...resp, data: { ...rest, saved_filename: path.basename(save.filePath) } };
        }
        return resp;
      } finally {
        mainWindow?.webContents.send('hub:write-freeze-changed', { active: false });
      }
    });

    ipcMain.handle('hub:pick-backup-json', async (event, opts?: { passphrase?: string; inspectOnly?: boolean }) => {
      const meta = assertTrustedSender(event);
      const pick = await dialog.showOpenDialog(mainWindow!, {
        title: 'Select Database Backup (.json)',
        properties: ['openFile'],
        filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      });
      if (pick.canceled || !pick.filePaths[0]) {
        return { ok: true, canceled: true };
      }
      const chosen = pick.filePaths[0];
      const resp = await bridge!.invoke(
        opts?.inspectOnly ? 'vault.inspect_backup' : 'backup.inspect',
        {
          source_path: chosen,
          passphrase: opts?.passphrase || undefined,
        },
        meta,
      );
      return {
        ...resp,
        filename: path.basename(chosen),
        // Opaque handle stays inside main? For simplicity, pass token map rather than raw path to Renderer!
        _fileToken: registerSelectedFileToken(chosen),
      };
    });

    ipcMain.handle('hub:restore-backup-token', async (event, opts: {
      fileToken: string;
      backup_passphrase?: string;
      ask_first_confirmed: boolean;
      migration_confirmed: boolean;
      preserve_dropped_notes?: boolean;
    }) => {
      const meta = assertTrustedSender(event);
      const chosen = resolveSelectedFileToken(opts.fileToken);
      if (!chosen) {
        return {
          id: 'restore-token',
          ok: false,
          error: {
            code: 'INVALID_PATH',
            message: 'Selected backup file session expired. Please pick the JSON file again.',
            remediation: 'Click Choose Backup JSON File to select the backup file again.',
          },
        };
      }
      mainWindow?.webContents.send('hub:write-freeze-changed', {
        active: true,
        reason: 'Restoring workspace from database JSON backup',
      });
      try {
        return await bridge!.invoke(
          'backup.restore',
          {
            source_path: chosen,
            backup_passphrase: opts.backup_passphrase || undefined,
            ask_first_confirmed: opts.ask_first_confirmed,
            migration_confirmed: opts.migration_confirmed,
            preserve_dropped_notes: opts.preserve_dropped_notes ?? true,
          },
          meta,
        );
      } finally {
        mainWindow?.webContents.send('hub:write-freeze-changed', { active: false });
      }
    });

    ipcMain.handle('hub:save-storage-zip', async (event, opts?: { defaultName?: string }) => {
      const meta = assertTrustedSender(event);
      const save = await dialog.showSaveDialog(mainWindow!, {
        title: 'Export Evidence Storage Archive (.zip)',
        defaultPath: opts?.defaultName ?? `daily-check-storage-${new Date().toISOString().slice(0, 10)}.zip`,
        filters: [{ name: 'Storage ZIP Archive', extensions: ['zip'] }],
      });
      if (save.canceled || !save.filePath) {
        return { ok: true, canceled: true };
      }
      mainWindow?.webContents.send('hub:write-freeze-changed', {
        active: true,
        reason: 'Exporting evidence storage ZIP archive',
      });
      try {
        const resp = await bridge!.invoke<Record<string, unknown>>(
          'storage.export_zip',
          { ask_first_confirmed: true, dest_path: save.filePath },
          meta,
        );
        if (resp.ok && resp.data) {
          const { dest_path: _hidden, ...rest } = resp.data;
          return { ...resp, data: { ...rest, saved_filename: path.basename(save.filePath) } };
        }
        return resp;
      } finally {
        mainWindow?.webContents.send('hub:write-freeze-changed', { active: false });
      }
    });

    ipcMain.handle('hub:pick-storage-zip', async (event) => {
      const meta = assertTrustedSender(event);
      const pick = await dialog.showOpenDialog(mainWindow!, {
        title: 'Import Evidence Storage Archive (.zip)',
        properties: ['openFile'],
        filters: [{ name: 'Storage ZIP Archive', extensions: ['zip'] }],
      });
      if (pick.canceled || !pick.filePaths[0]) {
        return { ok: true, canceled: true };
      }
      mainWindow?.webContents.send('hub:write-freeze-changed', {
        active: true,
        reason: 'Importing evidence storage ZIP archive',
      });
      try {
        const resp = await bridge!.invoke(
          'storage.import_zip',
          { ask_first_confirmed: true, source_path: pick.filePaths[0] },
          meta,
        );
        return { ...resp, filename: path.basename(pick.filePaths[0]) };
      } finally {
        mainWindow?.webContents.send('hub:write-freeze-changed', { active: false });
      }
    });

    ipcMain.handle('hub:pick-storage-zip-token', async (event) => {
      assertTrustedSender(event);
      const pick = await dialog.showOpenDialog(mainWindow!, {
        title: 'Select Evidence Storage Archive (.zip)',
        properties: ['openFile'],
        filters: [{ name: 'Storage ZIP Archive', extensions: ['zip'] }],
      });
      if (pick.canceled || !pick.filePaths[0]) {
        return { ok: true, canceled: true };
      }
      const chosen = pick.filePaths[0];
      return {
        ok: true,
        filename: path.basename(chosen),
        _zipToken: registerSelectedFileToken(chosen),
      };
    });

    ipcMain.handle('hub:create-and-restore-profile', async (event, opts: {
      workspace_name: string;
      owner_name: string;
      passphrase: string;
      timezone?: string;
      week_start?: string;
      starter_preset?: string;
      backupFileToken: string;
      zipFileToken?: string;
      backup_passphrase?: string;
    }) => {
      const meta = assertTrustedSender(event);
      const backupPath = resolveSelectedFileToken(opts.backupFileToken);
      if (!backupPath) {
        return {
          id: 'create-restore-token',
          ok: false,
          error: {
            code: 'INVALID_PATH',
            message: 'Selected backup JSON file session expired. Please choose the file again.',
            remediation: 'Click Choose Backup JSON File to select it again.',
          },
        };
      }
      let zipPath: string | undefined;
      if (opts.zipFileToken) {
        zipPath = resolveSelectedFileToken(opts.zipFileToken);
        if (!zipPath) {
          return {
            id: 'create-restore-zip-token',
            ok: false,
            error: {
              code: 'INVALID_PATH',
              message: 'Selected Storage ZIP file session expired. Please choose it again.',
              remediation: 'Click Choose Storage ZIP (Optional) to select it again.',
            },
          };
        }
      }
      mainWindow?.webContents.send('hub:write-freeze-changed', {
        active: true,
        reason: 'Creating new profile and restoring paired backup',
      });
      try {
        return await bridge!.invoke(
          'vault.create_and_restore',
          {
            workspace_name: opts.workspace_name,
            owner_name: opts.owner_name,
            passphrase: opts.passphrase,
            timezone: opts.timezone ?? 'UTC',
            week_start: opts.week_start ?? 'monday',
            starter_preset: opts.starter_preset ?? 'OfficeWorker',
            source_path: backupPath,
            storage_zip_path: zipPath,
            backup_passphrase: opts.backup_passphrase || undefined,
          },
          meta,
        );
      } finally {
        mainWindow?.webContents.send('hub:write-freeze-changed', { active: false });
      }
    });

    ipcMain.handle('hub:save-text-file', async (event, opts: {
      defaultName: string;
      content: string;
      filters?: Array<{ name: string; extensions: string[] }>;
    }) => {
      assertTrustedSender(event);
      const save = await dialog.showSaveDialog(mainWindow!, {
        title: 'Export File',
        defaultPath: opts.defaultName,
        filters: opts.filters ?? [{ name: 'All Supported', extensions: ['json', 'md', 'txt'] }],
      });
      if (save.canceled || !save.filePath) {
        return { ok: true, canceled: true };
      }
      fs.writeFileSync(save.filePath, opts.content, { encoding: 'utf8', mode: 0o600 });
      return { ok: true, filename: path.basename(save.filePath) };
    });

    ipcMain.handle('hub:pick-text-file', async (event, opts?: {
      filters?: Array<{ name: string; extensions: string[] }>;
      encoding?: 'utf8' | 'hex';
    }) => {
      assertTrustedSender(event);
      const pick = await dialog.showOpenDialog(mainWindow!, {
        title: 'Import File',
        properties: ['openFile'],
        filters: opts?.filters ?? [{ name: 'Supported Files', extensions: ['json', 'md', 'txt', 'wasm'] }],
      });
      if (pick.canceled || !pick.filePaths[0]) {
        return { ok: true, canceled: true };
      }
      const stat = fs.lstatSync(pick.filePaths[0]);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 16 * 1024 * 1024) {
        return { ok: false, error: 'Selected file must be a regular file under 16 MiB (no symlinks).' };
      }
      const raw = fs.readFileSync(pick.filePaths[0]);
      return {
        ok: true,
        filename: path.basename(pick.filePaths[0]),
        content: opts?.encoding === 'hex' ? raw.toString('hex') : raw.toString('utf8'),
      };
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

// Keep chosen absolute paths strictly inside Electron Main RAM (Renderer sees opaque UUID tokens only)
const selectedFileTokens = new Map<string, string>();

function registerSelectedFileToken(filePath: string): string {
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  if (selectedFileTokens.size > 20) {
    const first = selectedFileTokens.keys().next().value;
    if (first) selectedFileTokens.delete(first);
  }
  selectedFileTokens.set(token, filePath);
  return token;
}

function resolveSelectedFileToken(token: string): string | undefined {
  return selectedFileTokens.get(token);
}
