import React, { useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  Eye,
  EyeOff,
  FileJson,
  KeyRound,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { getBridge, ipcInvoke } from '../../src/ipc/client';
import type { MigrationPreview, StorageLinkStatus, VaultStatus } from '../../src/types';
import { PairedBackupNotice } from './Primitives';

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
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [preset, setPreset] = useState<'OfficeWorker' | 'SchoolStudent' | 'CollegeStudent'>('OfficeWorker');
  const [weekStart, setWeekStart] = useState<'monday' | 'sunday' | 'saturday'>('monday');
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [oneTimeKey, setOneTimeKey] = useState<string | null>(null);
  const [keyConfirmed, setKeyConfirmed] = useState(false);
  const [backupPass, setBackupPass] = useState('');
  const [selectedBackupName, setSelectedBackupName] = useState<string | null>(null);
  const [preview, setPreview] = useState<(MigrationPreview & { storage_status?: StorageLinkStatus }) | null>(null);
  const [busy, setBusy] = useState(false);

  const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const passTooShort = passphrase.length > 0 && passphrase.length < 12;
  const passMismatch = confirmPassphrase.length > 0 && passphrase !== confirmPassphrase;
  const canCreate = passphrase.length >= 12 && confirmPassphrase.length >= 12 && passphrase === confirmPassphrase && !busy;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.length < 12) {
      onError('Master passphrase must be at least 12 characters long.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      onError('Passphrases do not match. Please re-enter both fields identically.');
      return;
    }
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
      setConfirmPassphrase('');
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
    if (passphrase.length < 12) {
      onError('New passphrase must be at least 12 characters long.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      onError('New passphrases do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await ipcInvoke<{ new_recovery_key_once: string }>('vault.recover', {
        recovery_key: recoveryKeyInput,
        new_passphrase: passphrase,
      });
      setPassphrase('');
      setConfirmPassphrase('');
      setRecoveryKeyInput('');
      setOneTimeKey(res.new_recovery_key_once);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Recovery failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleInspectFile = async () => {
    const bridge = getBridge();
    if (!bridge?.pickBackupJson) {
      onError('File picker is available inside the Electron desktop application.');
      return;
    }
    setBusy(true);
    try {
      const res = await bridge.pickBackupJson({
        passphrase: backupPass || undefined,
        inspectOnly: true,
      });
      if (res.canceled) return;
      if (!res.ok || !res.data) {
        onError(res.error?.message ?? 'Backup inspection failed.');
        return;
      }
      setSelectedBackupName(res.filename ?? 'backup.json');
      setPreview(res.data);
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
            <button type="button" className={`tab ${mode === 'unlock' ? 'active' : ''}`} onClick={() => setMode('unlock')}>
              <Lock size={14} /> Unlock
            </button>
          )}
          {!status.initialized && (
            <button type="button" className={`tab ${mode === 'create' ? 'active' : ''}`} onClick={() => setMode('create')}>
              <ShieldCheck size={14} /> Create Workspace
            </button>
          )}
          {status.initialized && (
            <button type="button" className={`tab ${mode === 'recover' ? 'active' : ''}`} onClick={() => setMode('recover')}>
              <KeyRound size={14} /> Recover
            </button>
          )}
          <button type="button" className={`tab ${mode === 'restore' ? 'active' : ''}`} onClick={() => setMode('restore')}>
            <ArchiveRestore size={14} /> Setter Inspect
          </button>
        </div>

        {mode === 'create' && (
          <form onSubmit={handleCreate}>
            <div className="field">
              <label className="field-label">Workspace Name</label>
              <input className="input" value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder="e.g., Alex's Personal Hub" required />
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
              <label className="field-label" htmlFor="create-passphrase">Master Passphrase (≥ 12 characters)</label>
              <div className="input-with-action">
                <input
                  id="create-passphrase"
                  type={showPass ? 'text' : 'password'}
                  className="input"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Choose a strong 12+ character passphrase…"
                  minLength={12}
                  required
                />
                <button
                  type="button"
                  className="input-action-btn"
                  aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
                  onClick={() => setShowPass((v) => !v)}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {passTooShort && (
                <span className="small" role="alert" style={{ color: 'var(--danger)' }}>
                  Passphrase must be at least 12 characters ({passphrase.length}/12).
                </span>
              )}
            </div>
            <div className="field">
              <label className="field-label" htmlFor="confirm-passphrase">Confirm Passphrase</label>
              <div className="input-with-action">
                <input
                  id="confirm-passphrase"
                  type={showConfirmPass ? 'text' : 'password'}
                  className="input"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Re-enter your passphrase to confirm…"
                  minLength={12}
                  aria-invalid={passMismatch}
                  required
                />
                <button
                  type="button"
                  className="input-action-btn"
                  aria-label={showConfirmPass ? 'Hide confirm passphrase' : 'Show confirm passphrase'}
                  onClick={() => setShowConfirmPass((v) => !v)}
                >
                  {showConfirmPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {passMismatch && (
                <span className="small" role="alert" style={{ color: 'var(--danger)', fontWeight: 600 }}>
                  Passphrases do not match.
                </span>
              )}
              {confirmPassphrase.length >= 12 && !passMismatch && passphrase.length >= 12 && (
                <span className="small" style={{ color: 'var(--success)', fontWeight: 600 }}>
                  Passphrases match.
                </span>
              )}
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={!canCreate}>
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
              <label className="field-label" htmlFor="unlock-passphrase">Master Passphrase</label>
              <div className="input-with-action">
                <input
                  id="unlock-passphrase"
                  type={showPass ? 'text' : 'password'}
                  className="input"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Enter your workspace passphrase…"
                  required
                />
                <button
                  type="button"
                  className="input-action-btn"
                  aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
                  onClick={() => setShowPass((v) => !v)}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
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
              <div className="input-with-action">
                <input
                  type={showPass ? 'text' : 'password'}
                  className="input"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Choose a new passphrase…"
                  minLength={12}
                  required
                />
                <button type="button" className="input-action-btn" aria-label="Toggle passphrase visibility" onClick={() => setShowPass((v) => !v)}>
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <div className="field">
              <label className="field-label">Confirm New Passphrase</label>
              <div className="input-with-action">
                <input
                  type={showConfirmPass ? 'text' : 'password'}
                  className="input"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Re-enter your new passphrase…"
                  minLength={12}
                  required
                />
                <button type="button" className="input-action-btn" aria-label="Toggle confirm passphrase visibility" onClick={() => setShowConfirmPass((v) => !v)}>
                  {showConfirmPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {passMismatch && (
                <span className="small" role="alert" style={{ color: 'var(--danger)', fontWeight: 600 }}>
                  Passphrases do not match.
                </span>
              )}
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={!canCreate}>
              <KeyRound size={16} /> Recover & Rotate Keys
            </button>
          </form>
        )}

        {mode === 'restore' && (
          <div>
            <PairedBackupNotice mode="import" />
            <div className="field">
              <label className="field-label">Backup Passphrase (optional, if encrypted)</label>
              <input
                type="password"
                className="input"
                value={backupPass}
                onChange={(e) => setBackupPass(e.target.value)}
                placeholder="Leave blank for plaintext JSON backups…"
              />
            </div>
            <button type="button" className="btn btn-primary" style={{ width: '100%' }} onClick={handleInspectFile} disabled={busy}>
              <FileJson size={16} /> Choose Backup JSON File (.json)
            </button>
            {selectedBackupName && (
              <p className="small muted mt-2">
                Selected file: <strong className="mono">{selectedBackupName}</strong>
              </p>
            )}
            {preview && (
              <div className="banner banner-info mt-3" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                <strong>{preview.summary_message}</strong>
                <span className="small">
                  Source v{preview.source_version} → Target v{preview.target_version} · {preview.collection_diffs.length} difference(s)
                </span>
                <span className="small muted">
                  Unlock or create a workspace first, then import BOTH this JSON file and its paired Storage .zip in Settings → Paired Backup & Restore.
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
