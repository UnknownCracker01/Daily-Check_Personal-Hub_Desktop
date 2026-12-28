import React, { useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  KeyRound,
  Lock,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { MigrationPreview, VaultStatus } from '../../src/types';

export const VaultGate: React.FC<{
  status: VaultStatus;
  onUnlocked: () => void;
  onError: (msg: string) => void;
}> = ({ status, onUnlocked, onError }) => {
  const [mode, setMode] = useState<'unlock' | 'create' | 'recover' | 'restore'>(
    status.initialized ? 'unlock' : 'create',
  );
  const [wsName, setWsName] = useState('My Personal Hub');
  const [ownerName, setOwnerName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [preset, setPreset] = useState<'OfficeWorker' | 'SchoolStudent' | 'CollegeStudent'>('OfficeWorker');
  const [weekStart, setWeekStart] = useState<'monday' | 'sunday' | 'saturday'>('monday');
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [oneTimeKey, setOneTimeKey] = useState<string | null>(null);
  const [keyConfirmed, setKeyConfirmed] = useState(false);
  const [backupJson, setBackupJson] = useState('');
  const [backupPass, setBackupPass] = useState('');
  const [preview, setPreview] = useState<MigrationPreview | null>(null);
  const [busy, setBusy] = useState(false);

  const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await ipcInvoke<{ recovery_key_once: string }>('vault.create', {
        workspace_name: wsName,
        owner_name: ownerName || 'Owner',
        passphrase,
        timezone: detectedTz,
        week_start: weekStart,
        starter_preset: preset,
      });
      setPassphrase('');
      setOneTimeKey(res.recovery_key_once);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not create workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await ipcInvoke('vault.unlock', { passphrase });
      setPassphrase('');
      onUnlocked();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Unlock failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await ipcInvoke<{ new_recovery_key_once: string }>('vault.recover', {
        recovery_key: recoveryKeyInput,
        new_passphrase: passphrase,
      });
      setPassphrase('');
      setRecoveryKeyInput('');
      setOneTimeKey(res.new_recovery_key_once);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Recovery failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleInspect = async () => {
    setBusy(true);
    try {
      const p = await ipcInvoke<MigrationPreview>('vault.inspect_backup', {
        backup_json: backupJson,
        passphrase: backupPass || undefined,
      });
      setPreview(p);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Backup inspection failed.');
    } finally {
      setBusy(false);
    }
  };

  if (oneTimeKey) {
    return (
      <div className="vault-screen">
        <div className="vault-card">
          <div className="flex-row mb-3">
            <KeyRound size={24} color="var(--accent)" />
            <h1 className="page-title" style={{ fontSize: 20 }}>Save Your Recovery Key Offline</h1>
          </div>
          <div className="banner banner-warning">
            <AlertTriangle size={18} />
            <span>This Base32 recovery key is shown only once. Store it safely offline.</span>
          </div>
          <div
            className="card mono"
            style={{
              textAlign: 'center',
              fontSize: 16,
              letterSpacing: '0.06em',
              background: 'var(--bg-surface-alt)',
              userSelect: 'all',
            }}
          >
            {oneTimeKey}
          </div>
          <label className="flex-row mt-4" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={keyConfirmed}
              onChange={(e) => setKeyConfirmed(e.target.checked)}
            />
            <span>I have stored this Recovery Key safely offline outside this computer.</span>
          </label>
          <button
            className="btn btn-primary mt-4"
            style={{ width: '100%' }}
            disabled={!keyConfirmed}
            onClick={onUnlocked}
          >
            <ShieldCheck size={16} /> Enter Encrypted Workspace
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="vault-screen">
      <div className="vault-card">
        <div className="flex-row mb-3">
          <img src="./assets/svg/vault-shield.svg" alt="Encrypted Vault" style={{ width: 48, height: 48 }} />
          <div>
            <h1 className="page-title" style={{ fontSize: 22 }}>Daily Check — Personal Hub</h1>
            <p className="page-subtitle">Offline-first, SQLCipher AES-256 encrypted desktop workspace</p>
          </div>
        </div>

        <div className="tabs mb-4" style={{ width: '100%' }}>
          {status.initialized && (
            <button className={`tab ${mode === 'unlock' ? 'active' : ''}`} onClick={() => setMode('unlock')}>
              <Lock size={14} /> Unlock
            </button>
          )}
          {!status.initialized && (
            <button className={`tab ${mode === 'create' ? 'active' : ''}`} onClick={() => setMode('create')}>
              <ShieldCheck size={14} /> Create Workspace
            </button>
          )}
          {status.initialized && (
            <button className={`tab ${mode === 'recover' ? 'active' : ''}`} onClick={() => setMode('recover')}>
              <KeyRound size={14} /> Recover
            </button>
          )}
          <button className={`tab ${mode === 'restore' ? 'active' : ''}`} onClick={() => setMode('restore')}>
            <ArchiveRestore size={14} /> Setter Inspect
          </button>
        </div>

        {mode === 'create' && (
          <form onSubmit={handleCreate}>
            <div className="field">
              <label className="field-label">Workspace Name</label>
              <input className="input" value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder="e.g., Aryan's Personal Hub" required />
            </div>
            <div className="field">
              <label className="field-label">Your Name</label>
              <input className="input" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="e.g., Alex Morgan" required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label className="field-label">Starter Preset</label>
                <select className="select" value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)}>
                  <option value="OfficeWorker">Office Worker</option>
                  <option value="SchoolStudent">School Student</option>
                  <option value="CollegeStudent">College Student</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label">Week Start ({detectedTz})</label>
                <select className="select" value={weekStart} onChange={(e) => setWeekStart(e.target.value as typeof weekStart)}>
                  <option value="monday">Monday</option>
                  <option value="sunday">Sunday</option>
                  <option value="saturday">Saturday</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label className="field-label">Master Passphrase (≥ 12 characters)</label>
              <input
                type="password"
                className="input"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Choose a strong 12+ character passphrase…"
                minLength={12}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
              <ShieldCheck size={16} /> Create Encrypted Workspace
            </button>
          </form>
        )}

        {mode === 'unlock' && (
          <form onSubmit={handleUnlock}>
            <p className="muted small mb-3">
              Workspace: <strong>{status.workspace?.workspace_name ?? 'Personal Hub'}</strong>
            </p>
            <div className="field">
              <label className="field-label">Master Passphrase</label>
              <input
                type="password"
                className="input"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter your workspace passphrase…"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
              <Lock size={16} /> Unlock Workspace
            </button>
          </form>
        )}

        {mode === 'recover' && (
          <form onSubmit={handleRecover}>
            <div className="field">
              <label className="field-label">Base32 Recovery Key</label>
              <input
                className="input mono"
                value={recoveryKeyInput}
                onChange={(e) => setRecoveryKeyInput(e.target.value)}
                placeholder="XXXX-XXXX-XXXX-XXXX-…"
                required
              />
            </div>
            <div className="field">
              <label className="field-label">New Master Passphrase (≥ 12 chars)</label>
              <input
                type="password"
                className="input"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Choose a new passphrase…"
                minLength={12}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
              <KeyRound size={16} /> Recover & Rotate Keys
            </button>
          </form>
        )}

        {mode === 'restore' && (
          <div>
            <p className="muted small mb-3">
              Paste a portable JSON backup (or encrypted envelope) to inspect schema compatibility via <strong>Setter</strong>.
            </p>
            <div className="field">
              <label className="field-label">Backup JSON Payload</label>
              <textarea
                className="textarea mono"
                value={backupJson}
                onChange={(e) => setBackupJson(e.target.value)}
                placeholder='{"schema_version": 3, "exported_at": "...", "data": { ... }}'
              />
            </div>
            <div className="field">
              <label className="field-label">Backup Passphrase (if encrypted)</label>
              <input
                type="password"
                className="input"
                value={backupPass}
                onChange={(e) => setBackupPass(e.target.value)}
                placeholder="Leave blank for plaintext JSON backups…"
              />
            </div>
            <button type="button" className="btn btn-primary" onClick={handleInspect} disabled={busy || !backupJson.trim()}>
              <Upload size={15} /> Inspect via Setter
            </button>
            {preview && (
              <div className="banner banner-info mt-3" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                <strong>{preview.summary_message}</strong>
                <span className="small">
                  Source v{preview.source_version} → Target v{preview.target_version} · {preview.collection_diffs.length} difference(s)
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
