import React, { useEffect, useState } from 'react';
import {
  Download,
  FileJson,
  HardDrive,
  KeyRound,
  Palette,
  Settings2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { getBridge, ipcInvoke } from '../../src/ipc/client';
import type { MigrationPreview, StorageLinkStatus, ThemeId } from '../../src/types';
import { THEMES } from '../../src/types';
import { HeaderFilterBar, ModalDialog, PairedBackupNotice } from '../SharedUI/Primitives';

export const SettingsScreen: React.FC<{
  theme: ThemeId;
  density: 'normal' | 'compact';
  writeFrozen: boolean;
  storageStatus?: StorageLinkStatus | null;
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
  storageStatus,
  onThemeChange,
  onDensityChange,
  onRequestBackupExport,
  onError,
  onNotify,
  onWorkspaceRestored,
}) => {
  const [subTab, setSubTab] = useState<'appearance' | 'preferences' | 'backup' | 'security'>('appearance');
  const [prefs, setPrefs] = useState<Record<string, unknown>>({});
  const [workingHoursDraft, setWorkingHoursDraft] = useState('8');
  const [backupIntervalDraft, setBackupIntervalDraft] = useState('7');
  const [inactivityDaysDraft, setInactivityDaysDraft] = useState('90');
  const [health, setHealth] = useState<{ cipher_version: string; quick_check_ok: boolean; foreign_keys_ok: boolean } | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [diag, setDiag] = useState<string | null>(null);

  // Paired file-based Backup / Restore state (NO raw JSON paste boxes)
  const [restorePass, setRestorePass] = useState('');
  const [pickedFileName, setPickedFileName] = useState<string | null>(null);
  const [pickedFileToken, setPickedFileToken] = useState<string | null>(null);
  const [preview, setPreview] = useState<(MigrationPreview & { storage_status?: StorageLinkStatus }) | null>(null);
  const [askFirstOk, setAskFirstOk] = useState(false);
  const [liveStorage, setLiveStorage] = useState<StorageLinkStatus | null>(storageStatus ?? null);

  // Change passphrase modal
  const [passModalOpen, setPassModalOpen] = useState(false);
  const [newPass, setNewPass] = useState('');
  const [confirmNewPass, setConfirmNewPass] = useState('');

  const load = async () => {
    try {
      const [res, st] = await Promise.all([
        ipcInvoke<{
          preferences: Record<string, unknown>;
          health: { cipher_version: string; quick_check_ok: boolean; foreign_keys_ok: boolean };
          last_backup_at: string | null;
        }>('settings.get'),
        ipcInvoke<StorageLinkStatus>('storage.status').catch(() => null),
      ]);
      setPrefs(res.preferences);
      setWorkingHoursDraft(String(res.preferences.working_hours_per_day ?? 8));
      setBackupIntervalDraft(String(res.preferences.auto_backup_interval_days ?? 7));
      setInactivityDaysDraft(String(res.preferences.inactivity_delete_days ?? 90));
      setHealth(res.health);
      setLastBackup(res.last_backup_at);
      setLiveStorage(st);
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

  const handleImportJsonPick = async () => {
    const bridge = getBridge();
    if (!bridge?.pickBackupJson) {
      onError('Native file picker requires the Electron desktop app.');
      return;
    }
    try {
      const res = await bridge.pickBackupJson({ passphrase: restorePass || undefined });
      if (res.canceled) return;
      if (!res.ok || !res.data || !res._fileToken) {
        onError(res.error?.message ?? 'Could not inspect selected backup JSON file.');
        return;
      }
      setPickedFileName(res.filename ?? 'backup.json');
      setPickedFileToken(res._fileToken);
      setPreview(res.data);
      if (res.data.storage_status) setLiveStorage(res.data.storage_status);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Inspection failed.');
    }
  };

  const handleConfirmRestoreJson = async () => {
    const bridge = getBridge();
    if (!bridge?.restoreBackupToken || !pickedFileToken) return;
    try {
      const res = await bridge.restoreBackupToken({
        fileToken: pickedFileToken,
        backup_passphrase: restorePass || undefined,
        ask_first_confirmed: true,
        migration_confirmed: true,
        preserve_dropped_notes: true,
      });
      if (!res.ok) {
        onError(res.error?.message ?? 'Restore failed.');
        return;
      }
      if (res.data?.storage_status) setLiveStorage(res.data.storage_status);
      setPreview(null);
      setPickedFileToken(null);
      setAskFirstOk(false);
      setRestorePass('');
      onNotify('Database JSON restored! If you attached local files, import the paired Storage .zip next.');
      onWorkspaceRestored();
      load();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Restore failed.');
    }
  };

  const handleExportStorageZip = async () => {
    const bridge = getBridge();
    if (!bridge?.saveStorageZip) {
      onError('Native file export requires the Electron desktop app.');
      return;
    }
    const res = await bridge.saveStorageZip();
    if (res.canceled) return;
    if (!res.ok || !res.data) {
      onError(res.error?.message ?? 'Storage ZIP export failed.');
      return;
    }
    setLiveStorage(res.data.link_status);
    onNotify(`Exported ${res.data.exported_files} evidence file(s) to ${res.data.saved_filename}.`);
  };

  const handleImportStorageZip = async () => {
    const bridge = getBridge();
    if (!bridge?.pickStorageZip) {
      onError('Native file import requires the Electron desktop app.');
      return;
    }
    const res = await bridge.pickStorageZip();
    if (res.canceled) return;
    if (!res.ok || !res.data) {
      onError(res.error?.message ?? 'Storage ZIP import failed.');
      return;
    }
    setLiveStorage(res.data.link_status);
    onNotify(`Imported ${res.data.imported_files} evidence file(s) safely from ${res.filename}.`);
    onWorkspaceRestored();
  };

  const handleChangePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPass.length < 12 || newPass !== confirmNewPass) {
      onError('Passphrases must be at least 12 characters and match identically.');
      return;
    }
    try {
      await ipcInvoke('vault.change_passphrase', { new_passphrase: newPass });
      setNewPass('');
      setConfirmNewPass('');
      setPassModalOpen(false);
      onNotify('Master passphrase updated.');
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Failed to change passphrase.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings & Backups</h1>
          <p className="page-subtitle">5-Theme Fluent 2 gallery, workspace preferences, paired JSON + Storage ZIP backups, and SQLCipher health.</p>
        </div>
      </div>

      <HeaderFilterBar
        ariaLabel="Settings sections"
        activeId={subTab}
        onSelect={(id) => setSubTab(id as typeof subTab)}
        items={[
          { id: 'appearance', label: 'Appearance & Themes', icon: <Palette size={14} /> },
          { id: 'preferences', label: 'Preferences', icon: <Settings2 size={14} /> },
          { id: 'backup', label: 'Paired Backup & Restore', icon: <HardDrive size={14} /> },
          { id: 'security', label: 'Security & Diagnostics', icon: <ShieldCheck size={14} /> },
        ]}
      />

      {subTab === 'appearance' && (
        <div className="card">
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
      )}

      {subTab === 'preferences' && (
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
              <input
                type="number"
                className="input tabular"
                min={1}
                max={16}
                value={workingHoursDraft}
                onChange={(e) => setWorkingHoursDraft(e.target.value)}
                onBlur={() => {
                  const n = Number(workingHoursDraft);
                  if (Number.isInteger(n) && n >= 1 && n <= 16) {
                    if (n !== Number(prefs.working_hours_per_day ?? 8)) updatePref('working_hours_per_day', n);
                  } else {
                    setWorkingHoursDraft(String(prefs.working_hours_per_day ?? 8));
                  }
                }}
              />
            </div>
          </div>
          <div className="grid-2">
            <div className="field">
              <label className="field-label">Auto-Backup Interval (days)</label>
              <input
                type="number"
                className="input tabular"
                min={1}
                max={90}
                value={backupIntervalDraft}
                onChange={(e) => setBackupIntervalDraft(e.target.value)}
                onBlur={() => {
                  const n = Number(backupIntervalDraft);
                  if (Number.isInteger(n) && n >= 1 && n <= 90) {
                    if (n !== Number(prefs.auto_backup_interval_days ?? 7)) updatePref('auto_backup_interval_days', n);
                  } else {
                    setBackupIntervalDraft(String(prefs.auto_backup_interval_days ?? 7));
                  }
                }}
              />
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
      )}

      {subTab === 'backup' && (
        <div className="card">
          <h3 className="card-title mb-2"><HardDrive size={18} color="var(--accent)" /> Paired Database JSON + Storage ZIP Backup</h3>
          <p className="small muted">
            Native file dialogs protect your workspace — no raw JSON copy/paste required. Write-Freeze locks editing automatically while exporting or importing.
          </p>

          <PairedBackupNotice status={liveStorage} mode="export" />

          <div className="grid-2 mb-4">
            <div className="card" style={{ background: 'var(--bg-surface-alt)', boxShadow: 'none' }}>
              <h4 style={{ margin: '0 0 8px' }}>Export Workspace</h4>
              <div className="small muted mb-3">Export both files together into the same secure folder.</div>
              <div className="flex-row">
                <button className="btn btn-primary btn-sm" disabled={writeFrozen} onClick={onRequestBackupExport}>
                  <Download size={14} /> Export Database (.json)
                </button>
                <button className="btn btn-sm" disabled={writeFrozen} onClick={handleExportStorageZip}>
                  <HardDrive size={14} /> Export Storage (.zip)
                </button>
              </div>
            </div>

            <div className="card" style={{ background: 'var(--bg-surface-alt)', boxShadow: 'none' }}>
              <h4 style={{ margin: '0 0 8px' }}>Import / Restore Workspace</h4>
              <div className="field">
                <label className="field-label">Backup Passphrase (if encrypted)</label>
                <input
                  type="password"
                  className="input"
                  value={restorePass}
                  onChange={(e) => setRestorePass(e.target.value)}
                  placeholder="Leave blank for plaintext .json backups…"
                />
              </div>
              <div className="flex-row">
                <button className="btn btn-primary btn-sm" disabled={writeFrozen} onClick={handleImportJsonPick}>
                  <FileJson size={14} /> Import Database (.json)
                </button>
                <button className="btn btn-sm" disabled={writeFrozen} onClick={handleImportStorageZip}>
                  <Upload size={14} /> Import Storage (.zip)
                </button>
              </div>
            </div>
          </div>

          {pickedFileName && (
            <div className="small muted mb-2">
              Selected backup file: <strong className="mono">{pickedFileName}</strong>
            </div>
          )}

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
                <span>I understand Write-Freeze will lock editing and replace workspace records with this migrated backup (remember to also import the paired Storage .zip!).</span>
              </label>
              <button
                className="btn btn-primary btn-sm mt-2"
                disabled={!askFirstOk || writeFrozen}
                onClick={handleConfirmRestoreJson}
              >
                Confirm & Restore Database JSON
              </button>
            </div>
          )}
        </div>
      )}

      {subTab === 'security' && (
        <div className="grid-2">
          <div className="card">
            <h3 className="card-title mb-3"><ShieldCheck size={17} color="var(--success)" /> Database Health & Policies</h3>
            <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="flex-between"><span>SQLCipher Engine</span><span className="badge badge-success mono">{health?.cipher_version || 'Checking…'}</span></div>
              <div className="flex-between"><span>PRAGMA quick_check</span><span className="badge badge-success">{health?.quick_check_ok ? 'OK' : 'Check'}</span></div>
              <div className="flex-between"><span>Foreign Key Integrity</span><span className="badge badge-success">{health?.foreign_keys_ok ? 'OK' : 'Check'}</span></div>
              <div className="flex-between"><span>Custom CSS Layer (Custom/)</span><span className="badge">Disabled by default (v1)</span></div>
            </div>
            <div className="row-actions mt-4">
              <button className="btn btn-sm" onClick={() => setPassModalOpen(true)}>
                <KeyRound size={14} /> Change Passphrase
              </button>
              <button
                className="btn btn-sm"
                onClick={async () => {
                  const bundle = await ipcInvoke('diagnostics.redacted');
                  setDiag(JSON.stringify(bundle, null, 2));
                }}
              >
                Export Redacted Diagnostics
              </button>
            </div>
          </div>

          <div className="card">
            <h3 className="card-title mb-2">Inactivity Auto-Delete Policy</h3>
            <p className="small muted mb-3">
              Protect this device by automatically removing encrypted accounts that remain locked for too long.
              An amber countdown warning appears on the Login screen when 14 days or fewer remain.
            </p>
            <label className="flex-row small mb-3" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={prefs.auto_delete_enabled !== false}
                onChange={(e) => updatePref('auto_delete_enabled', e.target.checked)}
              />
              <span>Auto-delete this profile if inactive (default: enabled, 90 days)</span>
            </label>
            <div className="field">
              <label className="field-label" htmlFor="inactivity-days-input">Inactivity Threshold (days)</label>
              <div className="flex-row">
                <select
                  className="select"
                  value={String([30, 60, 90, 180, 365].includes(Number(prefs.inactivity_delete_days ?? 90)) ? Number(prefs.inactivity_delete_days ?? 90) : 'custom')}
                  disabled={prefs.auto_delete_enabled === false}
                  onChange={(e) => {
                    if (e.target.value !== 'custom') {
                      setInactivityDaysDraft(e.target.value);
                      updatePref('inactivity_delete_days', Number(e.target.value));
                    }
                  }}
                >
                  <option value="30">30 days (1 month)</option>
                  <option value="60">60 days (2 months)</option>
                  <option value="90">90 days (3 months — default)</option>
                  <option value="180">180 days (6 months)</option>
                  <option value="365">365 days (1 year)</option>
                  <option value="custom">Custom</option>
                </select>
                <input
                  id="inactivity-days-input"
                  type="number"
                  className="input tabular"
                  style={{ width: 96 }}
                  min={1}
                  max={3650}
                  disabled={prefs.auto_delete_enabled === false}
                  value={inactivityDaysDraft}
                  onChange={(e) => setInactivityDaysDraft(e.target.value)}
                  onBlur={() => {
                    const n = Number(inactivityDaysDraft);
                    if (Number.isInteger(n) && n >= 1 && n <= 3650) {
                      if (n !== Number(prefs.inactivity_delete_days ?? 90)) updatePref('inactivity_delete_days', n);
                    } else {
                      setInactivityDaysDraft(String(prefs.inactivity_delete_days ?? 90));
                    }
                  }}
                />
              </div>
            </div>
            <p className="small muted" style={{ marginBottom: 0 }}>
              All data lives in AES-256 SQLCipher inside private <code>0700</code>/<code>0600</code> directories.
              Attached evidence files use random UUID names, extension/magic validation, symlink refusal, and SHA-256 digests.
            </p>
          </div>
        </div>
      )}

      {diag && (
        <ModalDialog
          title="Redacted Diagnostic Bundle"
          subtitle="Secrets, passphrases, API keys, and home paths are scrubbed."
          size="md"
          onClose={() => setDiag(null)}
          footer={
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const bridge = getBridge();
                  if (bridge?.saveTextFile) {
                    const res = await bridge.saveTextFile({
                      defaultName: `daily-check-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
                      content: diag,
                      filters: [{ name: 'JSON', extensions: ['json'] }],
                    });
                    if (res.ok && !res.canceled) onNotify(`Diagnostics exported to ${res.filename}.`);
                  }
                }}
              >
                <Download size={14} /> Save Diagnostics (.json)
              </button>
              <button type="button" className="btn" onClick={() => setDiag(null)}>Close</button>
            </>
          }
        >
          <pre className="mono small" style={{ background: 'var(--bg-surface-alt)', padding: 12, borderRadius: 8, overflowX: 'auto', margin: 0 }}>
            {diag}
          </pre>
        </ModalDialog>
      )}

      {passModalOpen && (
        <ModalDialog
          title="Change Master Passphrase"
          size="sm"
          onClose={() => setPassModalOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setPassModalOpen(false)}>Cancel</button>
              <button
                type="submit"
                form="change-pass-form"
                className="btn btn-primary"
                disabled={newPass.length < 12 || newPass !== confirmNewPass}
              >
                Update Passphrase
              </button>
            </>
          }
        >
          <form id="change-pass-form" onSubmit={handleChangePassphrase}>
            <div className="field">
              <label className="field-label">New Master Passphrase (≥ 12 chars)</label>
              <input type="password" className="input" minLength={12} value={newPass} onChange={(e) => setNewPass(e.target.value)} required />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Confirm New Passphrase</label>
              <input type="password" className="input" minLength={12} value={confirmNewPass} onChange={(e) => setConfirmNewPass(e.target.value)} required />
              {confirmNewPass && newPass !== confirmNewPass && (
                <span className="small" role="alert" style={{ color: 'var(--danger)' }}>Passphrases do not match.</span>
              )}
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
};
