import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const MAX_IPC_FRAME_BYTES = 2 * 1024 * 1024; // 2 MiB
export const TRUSTED_APP_ORIGIN = 'app://hub';

/**
 * Extracts a canonical `scheme://host` origin from a frame URL.
 * Node's WHATWG URL parser returns `'null'` for custom non-special schemes
 * like `app://hub/index.html`, even though Chromium registers `app:` as standard.
 */
export function extractOrigin(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      return '';
    }
    if (parsed.origin && parsed.origin !== 'null') {
      return parsed.origin;
    }
    if (parsed.protocol && parsed.host) {
      return `${parsed.protocol}//${parsed.host}`;
    }
    return '';
  } catch {
    return '';
  }
}

export const ALLOWED_IPC_OPS = new Set<string>([
  'vault.status',
  'vault.create',
  'vault.unlock',
  'vault.recover',
  'vault.delete_profile',
  'vault.dismiss_notices',
  'vault.create_and_restore',
  'vault.lock',
  'vault.change_passphrase',
  'vault.rotate_recovery_key',
  'vault.inspect_backup',
  'vault.restore_from_backup',
  'diagnostics.redacted',
  'write_freeze.status',
  'overview.get',
  'search.global',
  'tasks.list',
  'tasks.create',
  'tasks.update',
  'tasks.duplicate',
  'tasks.archive',
  'tasks.delete',
  'tasks.preview_cascade',
  'tasks.apply_cascade',
  'skills.list',
  'skills.create',
  'skills.update',
  'skills.archive',
  'skills.restore',
  'skills.delete',
  'rubric.get',
  'rubric.update_progress',
  'learning.list',
  'learning.create',
  'learning.update',
  'learning.delete',
  'diary.get_by_date',
  'diary.list',
  'diary.upsert',
  'diary.archive',
  'diary.delete',
  'events.create',
  'events.update',
  'events.delete',
  'planners.weekly.get',
  'planners.weekly.upsert',
  'planners.weekly.delete',
  'planners.monthly.get',
  'planners.monthly.upsert',
  'planners.monthly.delete',
  'roadmaps.list',
  'roadmaps.create',
  'roadmaps.update',
  'roadmaps.export',
  'roadmaps.activate',
  'roadmaps.import',
  'roadmaps.fork',
  'roadmaps.update_node_mapping',
  'roadmaps.add_side_quest',
  'roadmaps.toggle_side_quest',
  'roadmaps.archive',
  'roadmaps.delete',
  'analytics.dashboard',
  'analytics.reviews.list',
  'analytics.reviews.freeze',
  'analytics.reviews.delete',
  'dropdowns.list',
  'dropdowns.add',
  'dropdowns.rename',
  'dropdowns.reorder',
  'dropdowns.toggle_active',
  'dropdowns.merge',
  'dropdowns.delete',
  'storage.status',
  'storage.list',
  'storage.get_meta',
  'storage.attach_file',
  'storage.preview',
  'storage.resolve_open_path',
  'storage.delete_file',
  'storage.export_zip',
  'storage.import_zip',
  'settings.get',
  'settings.update',
  'guide.status',
  'guide.update',
  'backup.inspect',
  'backup.export',
  'backup.restore',
  'ai.status',
  'ai.key.save',
  'ai.key.remove',
  'ai.key.test',
  'ai.read.preview_payload',
  'ai.read.ask',
  'ai.modify.propose',
  'ai.proposals.list',
  'ai.modify.approve',
  'ai.modify.reject',
  'ai.modify.undo',
  'ai.usage.summary',
  'plugins.list',
  'plugins.install',
  'plugins.set_grants',
  'plugins.revoke',
  'plugins.delete',
  'plugins.run',
]);

export interface BackendIpcResponse<T = unknown> {
  id: string;
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    remediation: string;
    field_hints?: Record<string, string>;
    retry_after_seconds?: number;
  };
  issued_session_token?: string;
}

export function encodeFrame(obj: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  if (body.length === 0 || body.length > MAX_IPC_FRAME_BYTES) {
    throw new Error(`IPC frame size ${body.length} exceeds 2 MiB limit.`);
  }
  const out = Buffer.allocUnsafe(4 + body.length);
  out.writeUInt32BE(body.length, 0);
  body.copy(out, 4);
  return out;
}

/**
 * Framed anonymous stdin/stdout pipe bridge to `daily-check-backend`.
 * Zero TCP/HTTP ports. Session token is held strictly in Electron Main RAM Buffer,
 * stripped before responses reach the Renderer, and zeroed on lock or shutdown.
 */
export class FramedIpcBridge {
  private child: ChildProcessWithoutNullStreams | null = null;
  private rxBuf: Buffer = Buffer.alloc(0);
  private pending = new Map<string, { resolve: (r: BackendIpcResponse) => void; reject: (e: Error) => void }>();
  private ramSessionToken: Buffer | null = null;

  constructor(
    private readonly backendBinPath: string,
    private readonly workspaceDir: string,
    private readonly pluginWorkerBin?: string,
    private readonly workingDir?: string,
  ) {}

  start(): void {
    if (this.child) return;
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (this.pluginWorkerBin) {
      env.DAILY_CHECK_PLUGIN_WORKER_BIN = this.pluginWorkerBin;
    }
    this.child = spawn(this.backendBinPath, ['--workspace-dir', this.workspaceDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      cwd: this.workingDir,
      windowsHide: true,
    });

    this.child.stdout.on('data', (chunk: Buffer) => {
      this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
      this.drainFrames();
    });

    this.child.on('exit', () => {
      this.zeroSessionToken();
      for (const [, entry] of this.pending) {
        entry.reject(new Error('Backend IPC process exited unexpectedly.'));
      }
      this.pending.clear();
      this.child = null;
    });
  }

  private drainFrames(): void {
    while (this.rxBuf.length >= 4) {
      const len = this.rxBuf.readUInt32BE(0);
      if (len === 0 || len > MAX_IPC_FRAME_BYTES) {
        this.rxBuf = Buffer.alloc(0);
        return;
      }
      if (this.rxBuf.length < 4 + len) return;
      const body = this.rxBuf.subarray(4, 4 + len);
      this.rxBuf = this.rxBuf.subarray(4 + len);

      let parsed: BackendIpcResponse;
      try {
        parsed = JSON.parse(body.toString('utf8')) as BackendIpcResponse;
      } catch {
        continue;
      }

      if (parsed.issued_session_token) {
        this.zeroSessionToken();
        this.ramSessionToken = Buffer.from(parsed.issued_session_token, 'utf8');
        delete parsed.issued_session_token;
      }

      const waiter = this.pending.get(parsed.id);
      if (waiter) {
        this.pending.delete(parsed.id);
        waiter.resolve(parsed);
      }
    }
  }

  zeroSessionToken(): void {
    if (this.ramSessionToken) {
      this.ramSessionToken.fill(0);
      this.ramSessionToken = null;
    }
  }

  hasSessionToken(): boolean {
    return this.ramSessionToken !== null && this.ramSessionToken.length > 0;
  }

  async invoke<T = unknown>(
    op: string,
    payload: Record<string, unknown> = {},
    meta: { origin?: string; isMainFrame?: boolean } = {},
  ): Promise<BackendIpcResponse<T>> {
    if (!ALLOWED_IPC_OPS.has(op)) {
      return {
        id: 'blocked',
        ok: false,
        error: {
          code: 'FORBIDDEN_OPERATION',
          message: `Operation '${op}' is not in the closed IPC allowlist.`,
          remediation: 'Use only supported desktop workspace actions.',
        },
      };
    }

    if (meta.isMainFrame === false) {
      return {
        id: 'blocked',
        ok: false,
        error: {
          code: 'INVALID_ORIGIN',
          message: 'Sub-frame IPC requests are blocked.',
          remediation: 'Reload the main application window.',
        },
      };
    }

    if (meta.origin !== undefined && meta.origin !== TRUSTED_APP_ORIGIN) {
      return {
        id: 'blocked',
        ok: false,
        error: {
          code: 'INVALID_ORIGIN',
          message: `Untrusted origin '${meta.origin}' blocked.`,
          remediation: 'Launch the app cleanly from app://hub.',
        },
      };
    }

    if (!this.child) {
      this.start();
    }

    const id = randomUUID();
    const frame = encodeFrame({
      id,
      op,
      payload,
      session_token: this.ramSessionToken ? this.ramSessionToken.toString('utf8') : undefined,
      origin: meta.origin ?? TRUSTED_APP_ORIGIN,
      is_main_frame: meta.isMainFrame ?? true,
    });

    const resp = await new Promise<BackendIpcResponse<T>>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (r) => resolve(r as BackendIpcResponse<T>),
        reject,
      });
      this.child!.stdin.write(frame, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });

    if (
      op === 'vault.lock' ||
      (op === 'vault.delete_profile' &&
        Boolean((resp.data as { locked_active?: boolean } | undefined)?.locked_active))
    ) {
      this.zeroSessionToken();
    }
    return resp;
  }

  stop(): void {
    this.zeroSessionToken();
    if (this.child) {
      try {
        this.child.stdin.end();
        this.child.kill();
      } catch {
        // already stopped
      }
      this.child = null;
    }
  }
}
