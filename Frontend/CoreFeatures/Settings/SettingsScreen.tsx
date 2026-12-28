import React, { useEffect, useState } from 'react';
import {
  Download,
  Palette,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { MigrationPreview, ThemeId } from '../../src/types';
import { THEMES } from '../../src/types';

export const SettingsScreen: React.FC<{
  theme: ThemeId;
  density: 'normal' | 'compact';
  writeFrozen: boolean;
  onThemeChange: (t: ThemeId) => void;
  onDensityChange: (d: 'normal' | 'compact') => void;
  onRequestBackupExport: () => void;
  onError: (msg: string) => void;
  onNotify: (msg: string) => void;
  onWorkspaceRestored: () => void;
}> = ({
  theme,
  density,
  writeFrozen,
  onThemeChange,
  onDensityChange,
  onRequestBackupExport,
  onError,
  onNotify,
  onWorkspaceRestored,
}) => {
  const [prefs, setPrefs] = useState<Record<string, unknown>>({});
  const [health, setHealth] = useState<{ cipher_version: string; quick_check_ok: boolean; foreign_keys_ok: boolean } | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [diag, setDiag] = useState<string | null>(null);

  // Setter migration restore state
  const [restoreJson, setRestoreJson] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [preview, setPreview] = useState<MigrationPreview | null>(null);
  const [askFirstOk, setAskFirstOk] = useState(false);

  const load = async () => {
    try {
      const res = await ipcInvoke<{
        preferences: Record<string, unknown>;
        health: { cipher_version: string; quick_check_ok: boolean; foreign_keys_ok: boolean };
        last_backup_at: string | null;
      }>('settings.get');
      setPrefs(res.preferences);
      setHealth(res.health);
      setLastBackup(res.last_backup_at);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not load settings.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const updatePref = async (key: string, value: unknown) => {
    try {
      await ipcInvoke('settings.update', { [key]: value });
      setPrefs((prev) => ({ ...prev, [key]: value }));
      onNotify('Preference saved.');
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Failed to save preference.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings & Backups</h1>
          <p className="page-subtitle">5-Theme Fluent 2 gallery, workspace preferences, SQLCipher health, and Setter backup migrator.</p>
        </div>
      </div>

      {/* 5-Theme Gallery */}
      <div className="card mb-4">
        <div className="flex-between mb-3">
          <h2 className="card-title"><Palette size={18} color="var(--accent)" /> 5-Theme Gallery</h2>
          <div className="tabs">
            <button className={`tab ${density === 'normal' ? 'active' : ''}`} onClick={() => onDensityChange('normal')}>Normal Density</button>
            <button className={`tab ${density === 'compact' ? 'active' : ''}`} onClick={() => onDensityChange('compact')}>Compact Density</button>
          </div>
        </div>
        <div className="grid-3">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onThemeChange(t.id)}
              className="card"
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                border: theme === t.id ? '2px solid var(--accent)' : '1px solid var(--border-subtle)',
                padding: 14,
              }}
            >
              <div className="flex-between mb-2">
                <div className="flex-row">
                  {t.swatch.map((hex, i) => (
                    <span
                      key={i}
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: '50%',
                        background: hex,
                        border: '1px solid rgba(128,128,128,0.4)',
                        display: 'inline-block',
                      }}
                    />
                  ))}
                </div>
                <span className="badge">{t.contrast}</span>
              </div>
              <strong>{t.name}</strong>
              <div className="small muted mt-2">{t.description}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Preferences & Health */}
      <div className="grid-2 mb-4">
        <div className="card">
          <h3 className="card-title mb-3">Workspace Preferences</h3>
          <div className="grid-2">
            <div className="field">
              <label className="field-label">Week Start</label>
              <select className="select" value={String(prefs.week_start ?? 'monday')} onChange={(e) => updatePref('week_start', e.target.value)}>
                <option value="monday">Monday</option>
                <option value="sunday">Sunday</option>
                <option value="saturday">Saturday</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label">Working Hours / Day</label>
              <input type="number" className="input tabular" min={1} max={16} value={Number(prefs.working_hours_per_day ?? 8)} onChange={(e) => updatePref('working_hours_per_day', Number(e.target.value))} />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label className="field-label">Auto-Backup Interval (days)</label>
              <input type="number" className="input tabular" min={1} max={90} value={Number(prefs.auto_backup_interval_days ?? 7)} onChange={(e) => updatePref('auto_backup_interval_days', Number(e.target.value))} />
            </div>
            <div className="field">
              <label className="field-label">Default Task View</label>
              <select className="select" value={String(prefs.default_task_view ?? 'list')} onChange={(e) => updatePref('default_task_view', e.target.value)}>
                <option value="list">List</option>
                <option value="cards">Cards</option>
                <option value="gantt">Gantt</option>
              </select>
            </div>
          </div>
          <div className="small muted">Last backup: <strong className="tabular">{lastBackup ?? 'Never'}</strong></div>
        </div>

        <div className="card">
          <h3 className="card-title mb-3"><ShieldCheck size={17} color="var(--success)" /> Database Health & Policies</h3>
          <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="flex-between"><span>SQLCipher Engine</span><span className="badge badge-success mono">{health?.cipher_version || 'Checking…'}</span></div>
            <div className="flex-between"><span>PRAGMA quick_check</span><span className="badge badge-success">{health?.quick_check_ok ? 'OK' : 'Check'}</span></div>
            <div className="flex-between"><span>Foreign Key Integrity</span><span className="badge badge-success">{health?.foreign_keys_ok ? 'OK' : 'Check'}</span></div>
            <div className="flex-between"><span>Custom CSS Layer (`Custom/`)</span><span className="badge">Disabled by default (v1)</span></div>
          </div>
          <div className="row-actions mt-4">
            <button className="btn btn-primary btn-sm" disabled={writeFrozen} onClick={onRequestBackupExport}>
              <Download size={14} /> Run Ask-First Backup
            </button>
            <button
              className="btn btn-sm"
              onClick={async () => {
                const bundle = await ipcInvoke('diagnostics.redacted');
                setDiag(JSON.stringify(bundle, null, 2));
              }}
            >
              View Redacted Diagnostics
            </button>
          </div>
        </div>
      </div>

      {/* Setter Restore & Migration Preview */}
      <div className="card">
        <h3 className="card-title mb-2"><Upload size={17} /> Restore Backup with Setter Schema Migrator</h3>
        <p className="small muted">Older (v1/v2) and newer (v4+) JSON backups are automatically inspected, diff-previewed, and migrated before touching SQLite.</p>
        <div className="field">
          <textarea className="textarea mono" value={restoreJson} onChange={(e) => setRestoreJson(e.target.value)} placeholder="Paste portable JSON or encrypted backup envelope…" />
        </div>
        <div className="grid-2">
          <div className="field">
            <label className="field-label">Backup Passphrase (if encrypted)</label>
            <input type="password" className="input" value={restorePass} onChange={(e) => setRestorePass(e.target.value)} placeholder="Leave empty for plaintext backups…" />
          </div>
          <div className="flex-row" style={{ alignItems: 'flex-end', paddingBottom: 12 }}>
            <button
              className="btn"
              disabled={!restoreJson.trim()}
              onClick={async () => {
                try {
                  const p = await ipcInvoke<MigrationPreview>('backup.inspect', {
                    backup_json: restoreJson,
                    passphrase: restorePass || undefined,
                  });
                  setPreview(p);
                } catch (err: unknown) {
                  onError((err as { message?: string })?.message ?? 'Inspection failed.');
                }
              }}
            >
              Inspect via Setter
            </button>
          </div>
        </div>
        {preview && (
          <div className="banner banner-info" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
            <strong>{preview.summary_message}</strong>
            {preview.collection_diffs.map((d) => (
              <div key={d.collection} className="small mono">
                {d.collection}: +{d.added_columns.length} added, -{d.removed_columns.length} removed, {d.renamed_columns.length} renamed
              </div>
            ))}
            <label className="flex-row small mt-2" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={askFirstOk} onChange={(e) => setAskFirstOk(e.target.checked)} />
              <span>I understand Write-Freeze will lock editing and replace workspace records with this migrated backup.</span>
            </label>
            <button
              className="btn btn-primary btn-sm mt-2"
              disabled={!askFirstOk || writeFrozen}
              onClick={async () => {
                try {
                  await ipcInvoke('backup.restore', {
                    backup_json: restoreJson,
                    backup_passphrase: restorePass || undefined,
                    ask_first_confirmed: true,
                    migration_confirmed: true,
                    preserve_dropped_notes: true,
                  });
                  onNotify('Backup restored safely.');
                  setPreview(null);
                  setAskFirstOk(false);
                  onWorkspaceRestored();
                } catch (err: unknown) {
                  onError((err as { message?: string })?.message ?? 'Restore failed.');
                }
              }}
            >
              Confirm & Restore Workspace
            </button>
          </div>
        )}
      </div>

      {diag && (
        <div className="overlay" role="dialog" aria-label="Redacted Diagnostics">
          <div className="modal">
            <h3 style={{ marginTop: 0 }}>Redacted Diagnostic Bundle</h3>
            <pre className="mono small" style={{ background: 'var(--bg-surface-alt)', padding: 12, borderRadius: 8, overflowX: 'auto' }}>{diag}</pre>
            <button className="btn mt-3" onClick={() => setDiag(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
};
