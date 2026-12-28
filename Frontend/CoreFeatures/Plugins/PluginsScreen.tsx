import React, { useEffect, useState } from 'react';
import { Ban, Play, Puzzle, ShieldCheck } from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';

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
  const [manifestRaw, setManifestRaw] = useState('');
  const [sigHex, setSigHex] = useState('');
  const [pubHex, setPubHex] = useState('');
  const [wasmHex, setWasmHex] = useState('');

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

  const install = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await ipcInvoke('plugins.install', {
        manifest_raw_json: manifestRaw,
        signature_hex: sigHex,
        publisher_pubkey_hex: pubHex,
        wasm_hex: wasmHex,
      });
      setManifestRaw('');
      setSigHex('');
      setPubHex('');
      setWasmHex('');
      onNotify('Ed25519-signed plugin verified and installed.');
      load();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Plugin installation refused.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Sandboxed Plugins</h1>
          <p className="page-subtitle">Out-of-process Wasmtime worker · zero WASI/host imports · Ed25519 raw-byte signature verification · 32 MiB / 2s cap.</p>
        </div>
      </div>

      <div className="grid-main-aside">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {plugins.length === 0 ? (
            <div className="card muted">
              <Puzzle size={22} color="var(--accent)" />
              <p>No plugins installed. Only Ed25519-signed pure-WASM modules are accepted.</p>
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
                    onClick={async () => {
                      try {
                        const res = await ipcInvoke<{ result: number }>('plugins.run', { id: pl.id, input_value: 21 });
                        onNotify(`Sandbox result: ${res.result}`);
                      } catch (err: unknown) {
                        onError((err as { message?: string })?.message ?? 'Plugin run failed.');
                      }
                    }}
                  >
                    <Play size={13} /> Test Run (21)
                  </button>
                  <button
                    className="btn btn-danger btn-sm"
                    disabled={writeFrozen || pl.revoked}
                    onClick={async () => {
                      await ipcInvoke('plugins.revoke', { id: pl.id });
                      onNotify('Plugin revoked.');
                      load();
                    }}
                  >
                    <Ban size={13} /> Revoke
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <form className="card" onSubmit={install}>
          <h3 className="card-title mb-3">Install Signed Plugin Bundle</h3>
          <div className="field"><label className="field-label">Raw Manifest JSON</label><textarea className="textarea mono" value={manifestRaw} onChange={(e) => setManifestRaw(e.target.value)} placeholder='{"id":"...", "wasm_sha256_hex":"..."}' required /></div>
          <div className="field"><label className="field-label">Ed25519 Signature (hex)</label><input className="input mono" value={sigHex} onChange={(e) => setSigHex(e.target.value)} required /></div>
          <div className="field"><label className="field-label">Publisher Public Key (hex)</label><input className="input mono" value={pubHex} onChange={(e) => setPubHex(e.target.value)} required /></div>
          <div className="field"><label className="field-label">WASM Binary (hex)</label><textarea className="textarea mono" value={wasmHex} onChange={(e) => setWasmHex(e.target.value)} required /></div>
          <button type="submit" className="btn btn-primary" disabled={writeFrozen}>Verify & Install</button>
        </form>
      </div>
    </div>
  );
};
