import React, { useEffect, useState } from 'react';
import { Ban, FileUp, Play, Plus, Puzzle, ShieldCheck, Trash2 } from 'lucide-react';
import { getBridge, ipcInvoke } from '../../src/ipc/client';
import { ModalDialog } from '../SharedUI/Primitives';

interface InstalledPlugin {
  id: string;
  name: string;
  version: string;
  publisher_pubkey_hex: string;
  wasm_sha256_hex: string;
  granted_permissions: string[];
  revoked: boolean;
  installed_at: string;
}

export const PluginsScreen: React.FC<{
  writeFrozen: boolean;
  onError: (msg: string) => void;
  onNotify: (msg: string) => void;
}> = ({ writeFrozen, onError, onNotify }) => {
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [installOpen, setInstallOpen] = useState(false);
  const [bundleName, setBundleName] = useState<string | null>(null);
  const [runTarget, setRunTarget] = useState<InstalledPlugin | null>(null);
  const [runInput, setRunInput] = useState(21);

  const load = async () => {
    try {
      const list = await ipcInvoke<InstalledPlugin[]>('plugins.list');
      setPlugins(list);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not load plugins.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleInstallBundleFile = async () => {
    const bridge = getBridge();
    if (!bridge?.pickTextFile) {
      onError('Native file picker requires the Electron desktop app.');
      return;
    }
    try {
      const picked = await bridge.pickTextFile({
        filters: [{ name: 'Signed Plugin Bundle JSON', extensions: ['json'] }],
        encoding: 'utf8',
      });
      if (picked.canceled) return;
      if (!picked.ok || !picked.content) {
        onError(picked.error ?? 'Could not read plugin bundle file.');
        return;
      }
      setBundleName(picked.filename ?? 'plugin-bundle.json');
      const parsed = JSON.parse(picked.content) as {
        manifest_raw_json?: string;
        signature_hex?: string;
        publisher_pubkey_hex?: string;
        wasm_hex?: string;
      };
      await ipcInvoke('plugins.install', {
        manifest_raw_json: parsed.manifest_raw_json ?? '',
        signature_hex: parsed.signature_hex ?? '',
        publisher_pubkey_hex: parsed.publisher_pubkey_hex ?? '',
        wasm_hex: parsed.wasm_hex ?? '',
      });
      setInstallOpen(false);
      onNotify(`Ed25519-signed plugin (${picked.filename}) verified and installed.`);
      load();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Plugin installation refused.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await ipcInvoke('plugins.delete', { id });
      onNotify('Plugin uninstalled.');
      load();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not uninstall plugin.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Sandboxed Plugins</h1>
          <p className="page-subtitle">Out-of-process Wasmtime worker · zero WASI/host imports · Ed25519 raw-byte signature verification · 32 MiB / 2s cap.</p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
          <span title="Plugin installation is paused until v1 plugins are published.">
            <button
              type="button"
              className="btn btn-primary"
              disabled
              aria-disabled="true"
              title="Plugin installation is paused until v1 plugins are published."
            >
              <Plus size={15} /> Add Plugin
            </button>
          </span>
          <span className="hint-text">
            Plugin installation is paused until v1 plugins are published.
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {plugins.length === 0 ? (
          <div className="card muted" style={{ textAlign: 'center', padding: 32 }}>
            <Puzzle size={26} color="var(--accent)" />
            <p className="mt-2">No plugins installed. Install a signed <code>.json</code> plugin bundle file to verify its Ed25519 signature offline.</p>
          </div>
        ) : (
          plugins.map((pl) => (
            <div key={pl.id} className="card">
              <div className="flex-between mb-2">
                <div>
                  <strong>{pl.name}</strong> <span className="badge mono">v{pl.version}</span>
                </div>
                <span className={`badge ${pl.revoked ? 'badge-danger' : 'badge-success'}`}>
                  {pl.revoked ? 'Revoked' : 'Verified'}
                </span>
              </div>
              <div className="small muted mono mb-2">Pubkey: {pl.publisher_pubkey_hex.slice(0, 18)}…</div>
              <div className="flex-row">
                <button
                  className="btn btn-sm"
                  disabled={writeFrozen || pl.revoked}
                  onClick={async () => {
                    await ipcInvoke('plugins.set_grants', { id: pl.id, granted_permissions: ['compute:transform'] });
                    onNotify('Grant updated.');
                    load();
                  }}
                >
                  <ShieldCheck size={13} /> Grant compute:transform
                </button>
                <button
                  className="btn btn-sm"
                  disabled={writeFrozen || pl.revoked}
                  onClick={() => setRunTarget(pl)}
                >
                  <Play size={13} /> Test Run
                </button>
                <button
                  className="btn btn-sm"
                  disabled={writeFrozen || pl.revoked}
                  onClick={async () => {
                    await ipcInvoke('plugins.revoke', { id: pl.id });
                    onNotify('Plugin revoked.');
                    load();
                  }}
                >
                  <Ban size={13} /> Revoke
                </button>
                <button
                  className="btn btn-danger btn-sm"
                  disabled={writeFrozen}
                  onClick={() => handleDelete(pl.id)}
                  title="Uninstall plugin"
                >
                  <Trash2 size={13} /> Uninstall
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {installOpen && (
        <ModalDialog
          title="Install Signed Plugin Bundle"
          subtitle="Select a signed .json bundle file containing raw manifest JSON, Ed25519 signature, publisher public key, and pure WASM payload."
          size="md"
          onClose={() => setInstallOpen(false)}
          footer={<button type="button" className="btn" onClick={() => setInstallOpen(false)}>Close</button>}
        >
          <p className="small muted">
            The Ed25519 signature is verified over raw manifest bytes <strong>before</strong> JSON parsing. Any WASI or host imports are refused automatically.
          </p>
          <button type="button" className="btn btn-primary" disabled={writeFrozen} onClick={handleInstallBundleFile}>
            <FileUp size={15} /> Choose Signed Bundle (.json)…
          </button>
          {bundleName && <p className="small muted mt-2">Last selected: <strong className="mono">{bundleName}</strong></p>}
        </ModalDialog>
      )}

      {runTarget && (
        <ModalDialog
          title={`Run ${runTarget.name}`}
          size="sm"
          onClose={() => setRunTarget(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRunTarget(null)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  try {
                    const res = await ipcInvoke<{ result: number }>('plugins.run', {
                      id: runTarget.id,
                      input_value: Number(runInput) || 0,
                    });
                    onNotify(`Sandbox result: ${res.result}`);
                    setRunTarget(null);
                  } catch (err: unknown) {
                    onError((err as { message?: string })?.message ?? 'Plugin run failed.');
                  }
                }}
              >
                <Play size={14} /> Run in Sandbox
              </button>
            </>
          }
        >
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="field-label">Input Integer</label>
            <input type="number" className="input tabular" value={runInput} onChange={(e) => setRunInput(Number(e.target.value))} />
          </div>
        </ModalDialog>
      )}
    </div>
  );
};
