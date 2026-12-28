import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { resolveSafeAssetPath, STRICT_CSP } from '../../Wrap/src/protocol';
import { ALLOWED_IPC_OPS, encodeFrame, extractOrigin, FramedIpcBridge, TRUSTED_APP_ORIGIN } from '../../Wrap/src/ipcBridge';
import { markBootHealthy, recordBootAttempt } from '../../Wrap/src/recoverySlots';

const require = createRequire(import.meta.url);
const fuses = require('../../Wrap/fuses.config.cjs');

describe('Wrap Hardening, CSP, Path Traversal, Fuses & Recovery Slots', () => {
  it('enforces strict connect-src none CSP and safe asset protocol', () => {
    expect(STRICT_CSP).toContain("connect-src 'none'");
    expect(STRICT_CSP).toContain("frame-ancestors 'none'");
    expect(STRICT_CSP).toContain("default-src 'none'");

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-proto-'));
    fs.writeFileSync(path.join(tmp, 'index.html'), '<h1>ok</h1>');
    expect(resolveSafeAssetPath(tmp, `${TRUSTED_APP_ORIGIN}/index.html`)).not.toBeNull();
    expect(resolveSafeAssetPath(tmp, `${TRUSTED_APP_ORIGIN}/../../etc/passwd`)).toBeNull();
    expect(resolveSafeAssetPath(tmp, 'https://evil.example.com/index.html')).toBeNull();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('rejects unknown IPC ops, sub-frames, and untrusted origins before spawning', async () => {
    const bridge = new FramedIpcBridge('/nonexistent-bin', '/tmp');
    const badOp = await bridge.invoke('shell.exec', {});
    expect(badOp.ok).toBe(false);
    expect(badOp.error?.code).toBe('FORBIDDEN_OPERATION');

    const badFrame = await bridge.invoke('vault.status', {}, { isMainFrame: false });
    expect(badFrame.ok).toBe(false);
    expect(badFrame.error?.code).toBe('INVALID_ORIGIN');

    const badOrigin = await bridge.invoke('vault.status', {}, { origin: 'https://evil.example.com' });
    expect(badOrigin.ok).toBe(false);
    expect(badOrigin.error?.code).toBe('INVALID_ORIGIN');

    const emptyOrigin = await bridge.invoke('vault.status', {}, { origin: '' });
    expect(emptyOrigin.ok).toBe(false);
    expect(emptyOrigin.error?.code).toBe('INVALID_ORIGIN');

    expect(extractOrigin('app://hub/index.html')).toBe(TRUSTED_APP_ORIGIN);
    expect(extractOrigin('app://evil/index.html')).toBe('app://evil');
    expect(extractOrigin('file:///etc/passwd')).toBe('');
    expect(extractOrigin('https://evil.example.com/page')).toBe('https://evil.example.com');

    expect(ALLOWED_IPC_OPS.has('vault.status')).toBe(true);
    expect(ALLOWED_IPC_OPS.has('exec.command')).toBe(false);
  });

  it('enforces Electron Fuses production security switches', () => {
    expect(fuses.RunAsNode).toBe(false);
    expect(fuses.EnableNodeOptionsEnvironmentVariable).toBe(false);
    expect(fuses.EnableNodeCliInspectArguments).toBe(false);
    expect(fuses.EnableEmbeddedAsarIntegrityValidation).toBe(true);
    expect(fuses.OnlyLoadAppFromAsar).toBe(true);
  });

  it('flips A/B recovery slot after 3 failed boots and resets when healthy', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-slot-'));
    expect(recordBootAttempt(tmp).active_slot).toBe('slot-a');
    expect(recordBootAttempt(tmp).active_slot).toBe('slot-a');
    const flipped = recordBootAttempt(tmp);
    expect(flipped.active_slot).toBe('slot-b');
    expect(flipped.fallback_triggered).toBe(true);
    const healthy = markBootHealthy(tmp);
    expect(healthy.consecutive_failures).toBe(0);
    expect(healthy.fallback_triggered).toBe(false);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('encodes 4-byte big-endian framed IPC payloads accurately', () => {
    const buf = encodeFrame({ op: 'vault.status' });
    const declared = buf.readUInt32BE(0);
    expect(declared).toBe(buf.length - 4);
    expect(JSON.parse(buf.subarray(4).toString('utf8')).op).toBe('vault.status');
  });
});
