import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  ArrowLeft,
  Eye,
  EyeOff,
  FileJson,
  HardDrive,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { getBridge, ipcInvoke } from '../../src/ipc/client';
import type {
  MigrationPreview,
  ProfileStatusView,
  StorageLinkStatus,
  VaultStatus,
} from '../../src/types';
import { ModalDialog, PairedBackupNotice } from './Primitives';

const PRESET_LABELS: Record<string, string> = {
  OfficeWorker: 'Office Worker',
  SchoolStudent: 'School Student',
  CollegeStudent: 'College Student',
};

function formatPreset(preset: string): string {
  return PRESET_LABELS[preset] ?? preset;
}

function formatLastUnlocked(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'Unknown';
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return 'Unknown';
  }
}

export const VaultGate: React.FC<{
  status: VaultStatus;
  onUnlocked: () => void;
  onError: (msg: string) => void;
}> = ({ status, onUnlocked, onError }) => {
  const profiles: ProfileStatusView[] = useMemo(() => {
    if (status.profiles && status.profiles.length > 0) {
      return status.profiles;
    }
    if (status.initialized && status.workspace) {
      return [
        {
          workspace_id: status.workspace.workspace_id,
          display_name: status.workspace.owner_name || status.workspace.workspace_name,
          preset: 'OfficeWorker',
          last_unlocked_ms: Date.now(),
          inactivity_delete_days: 90,
          auto_delete_enabled: true,
          inactive_days: 0,
          days_remaining: 90,
          inactivity_warning: false,
        },
      ];
    }
    return [];
  }, [status.initialized, status.profiles, status.workspace]);

  const removalNotices = status.removal_notices ?? [];

  const [mode, setMode] = useState<'profiles' | 'create' | 'restore'>(
    profiles.length > 0 ? 'profiles' : 'create',
  );
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [signInStep, setSignInStep] = useState<'passphrase' | 'recover'>('passphrase');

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

  // Restore into new profile state (native file pickers only — zero raw JSON textareas)
  const [backupPass, setBackupPass] = useState('');
  const [selectedBackupName, setSelectedBackupName] = useState<string | null>(null);
  const [backupFileToken, setBackupFileToken] = useState<string | null>(null);
  const [selectedZipName, setSelectedZipName] = useState<string | null>(null);
  const [zipFileToken, setZipFileToken] = useState<string | null>(null);
  const [preview, setPreview] = useState<(MigrationPreview & { storage_status?: StorageLinkStatus }) | null>(null);

  // Delete profile modal state
  const [deleteTarget, setDeleteTarget] = useState<ProfileStatusView | null>(null);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);

  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (profiles.length === 0 && mode === 'profiles') {
      setMode('create');
      setSelectedProfileId(null);
    }
    if (selectedProfileId && !profiles.some((p) => p.workspace_id === selectedProfileId)) {
      setSelectedProfileId(null);
      setSignInStep('passphrase');
    }
  }, [profiles, mode, selectedProfileId]);

  const selectedProfile = profiles.find((p) => p.workspace_id === selectedProfileId) ?? null;

  const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const passTooShort = passphrase.length > 0 && passphrase.length < 12;
  const passMismatch = confirmPassphrase.length > 0 && passphrase !== confirmPassphrase;
  const canCreate =
    passphrase.length >= 12 &&
    confirmPassphrase.length >= 12 &&
    passphrase === confirmPassphrase &&
    !busy;
  const canRestoreCreate = Boolean(backupFileToken) && ownerName.trim().length > 0 && canCreate;

  const clearPassFields = () => {
    setPassphrase('');
    setConfirmPassphrase('');
    setRecoveryKeyInput('');
    setShowPass(false);
    setShowConfirmPass(false);
  };

  const handleDismissNotices = async () => {
    setBusy(true);
    try {
      await ipcInvoke('vault.dismiss_notices');
      onUnlocked();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not dismiss notices.');
    } finally {
      setBusy(false);
    }
  };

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
      clearPassFields();
      setOneTimeKey(res.recovery_key_once);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not create workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfile) return;
    setBusy(true);
    try {
      await ipcInvoke('vault.unlock', {
        workspace_id: selectedProfile.workspace_id,
        passphrase,
      });
      clearPassFields();
      onUnlocked();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Unlock failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfile) return;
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
        workspace_id: selectedProfile.workspace_id,
        recovery_key: recoveryKeyInput,
        new_passphrase: passphrase,
      });
      clearPassFields();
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
      setBackupFileToken(res._fileToken ?? null);
      setPreview(res.data);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Backup inspection failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePickStorageZip = async () => {
    const bridge = getBridge();
    if (!bridge?.pickStorageZipToken) {
      onError('Storage ZIP picker is available inside the Electron desktop application.');
      return;
    }
    setBusy(true);
    try {
      const res = await bridge.pickStorageZipToken();
      if (res.canceled) return;
      if (!res.ok || !res._zipToken) {
        onError('Could not select Storage ZIP archive.');
        return;
      }
      setSelectedZipName(res.filename ?? 'storage.zip');
      setZipFileToken(res._zipToken);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAndRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    const bridge = getBridge();
    if (!bridge?.createAndRestoreProfile || !backupFileToken) {
      onError('Select a backup JSON file inside the Electron desktop app first.');
      return;
    }
    if (passphrase.length < 12 || passphrase !== confirmPassphrase) {
      onError('Passphrases must be at least 12 characters and match identically.');
      return;
    }
    setBusy(true);
    try {
      const res = await bridge.createAndRestoreProfile({
        workspace_name: wsName,
        owner_name: ownerName || 'Owner',
        passphrase,
        timezone: detectedTz,
        week_start: weekStart,
        starter_preset: preset,
        backupFileToken,
        zipFileToken: zipFileToken ?? undefined,
        backup_passphrase: backupPass || undefined,
      });
      if (!res.ok || !res.data) {
        onError(res.error?.message ?? 'Could not restore backup into a new profile.');
        return;
      }
      clearPassFields();
      setBackupPass('');
      setOneTimeKey(res.data.recovery_key_once);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not restore backup into a new profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteProfile = async () => {
    if (!deleteTarget || !deleteConfirmed) return;
    setBusy(true);
    try {
      await ipcInvoke('vault.delete_profile', {
        workspace_id: deleteTarget.workspace_id,
        confirm_delete: true,
      });
      if (selectedProfileId === deleteTarget.workspace_id) {
        setSelectedProfileId(null);
      }
      setDeleteTarget(null);
      setDeleteConfirmed(false);
      onUnlocked();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not delete account.');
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
      <div className="vault-card" style={{ maxWidth: 560 }}>
        <div className="flex-row mb-3">
          <img src="./assets/svg/vault-shield.svg" alt="Encrypted Vault" style={{ width: 48, height: 48 }} />
          <div>
            <h1 className="page-title" style={{ fontSize: 22 }}>Daily Check — Personal Hub</h1>
            <p className="page-subtitle">Isolated multi-user encrypted workspaces on this device</p>
          </div>
        </div>

        {removalNotices.length > 0 && (
          <div
            className="banner banner-warning mb-3"
            role="status"
            style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}
          >
            <div className="flex-between" style={{ width: '100%' }}>
              <span className="flex-row">
                <AlertTriangle size={16} />
                <strong>Expired Profile Cleanup Notice</strong>
              </span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={handleDismissNotices}
              >
                Dismiss
              </button>
            </div>
            {removalNotices.map((n) => (
              <span key={`${n.workspace_id}-${n.removed_at_ms}`} className="small">
                {n.message}
              </span>
            ))}
          </div>
        )}

        <div className="tabs mb-4" style={{ width: '100%' }}>
          {profiles.length > 0 && (
            <button
              type="button"
              className={`tab ${mode === 'profiles' ? 'active' : ''}`}
              onClick={() => {
                setMode('profiles');
                clearPassFields();
              }}
            >
              <Users size={14} /> Profiles ({profiles.length})
            </button>
          )}
          <button
            type="button"
            className={`tab ${mode === 'create' ? 'active' : ''}`}
            onClick={() => {
              setMode('create');
              setSelectedProfileId(null);
              clearPassFields();
            }}
          >
            <UserPlus size={14} /> {profiles.length > 0 ? 'Sign Up' : 'Create Workspace'}
          </button>
          <button
            type="button"
            className={`tab ${mode === 'restore' ? 'active' : ''}`}
            onClick={() => {
              setMode('restore');
              setSelectedProfileId(null);
              clearPassFields();
            }}
          >
            <ArchiveRestore size={14} /> Restore Backup
          </button>
        </div>

        {/* ==================== Profiles / Sign In ==================== */}
        {mode === 'profiles' && !selectedProfile && (
          <div>
            <p className="small muted mb-3">
              Select your profile on this device to sign in. Each account uses its own encrypted database, attachment vault, and OS Keychain namespace.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {profiles.map((p) => (
                <div
                  key={p.workspace_id}
                  className="card"
                  style={{
                    padding: '12px 14px',
                    boxShadow: 'none',
                    border: p.inactivity_warning ? '1px solid var(--warning)' : '1px solid var(--border-subtle)',
                  }}
                >
                  <div className="flex-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0 }}>
                      <div className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 15 }}>{p.display_name}</strong>
                        <span className="badge badge-accent">{formatPreset(p.preset)}</span>
                        {p.inactivity_warning && p.days_remaining !== null && (
                          <span className="badge badge-warning">
                            <AlertTriangle size={12} /> Auto-deletes in {p.days_remaining}{' '}
                            {p.days_remaining === 1 ? 'day' : 'days'}
                          </span>
                        )}
                      </div>
                      <div className="small muted mt-1">
                        Last unlocked: <span className="tabular">{formatLastUnlocked(p.last_unlocked_ms)}</span>
                        {!p.auto_delete_enabled && ' · Auto-delete paused'}
                      </div>
                    </div>
                    <div className="flex-row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          setSelectedProfileId(p.workspace_id);
                          setSignInStep('passphrase');
                          clearPassFields();
                        }}
                      >
                        <Lock size={14} /> Sign In
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Delete account ${p.display_name}`}
                        title="Delete Account"
                        onClick={() => {
                          setDeleteTarget(p);
                          setDeleteConfirmed(false);
                        }}
                      >
                        <Trash2 size={14} color="var(--danger)" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {mode === 'profiles' && selectedProfile && signInStep === 'passphrase' && (
          <form onSubmit={handleUnlock}>
            <div className="flex-between mb-3">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setSelectedProfileId(null);
                  clearPassFields();
                }}
              >
                <ArrowLeft size={14} /> All Profiles
              </button>
              <span className="badge badge-accent">{formatPreset(selectedProfile.preset)}</span>
            </div>
            <p className="muted small mb-3">
              Signing in as <strong>{selectedProfile.display_name}</strong>
              {selectedProfile.inactivity_warning && selectedProfile.days_remaining !== null && (
                <>
                  {' '}
                  — <strong style={{ color: 'var(--warning)' }}>
                    {selectedProfile.days_remaining} {selectedProfile.days_remaining === 1 ? 'day' : 'days'} left before inactivity auto-delete
                  </strong>
                </>
              )}
            </p>
            <div className="field">
              <label className="field-label" htmlFor="unlock-passphrase">Master Passphrase</label>
              <div className="input-with-action">
                <input
                  id="unlock-passphrase"
                  autoFocus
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
              <Lock size={16} /> Sign In to Workspace
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm mt-3"
              style={{ width: '100%' }}
              onClick={() => {
                setSignInStep('recover');
                clearPassFields();
              }}
            >
              <KeyRound size={14} /> Forgot passphrase? Recover with Key
            </button>
          </form>
        )}

        {mode === 'profiles' && selectedProfile && signInStep === 'recover' && (
          <form onSubmit={handleRecover}>
            <div className="flex-between mb-3">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setSignInStep('passphrase');
                  clearPassFields();
                }}
              >
                <ArrowLeft size={14} /> Back to Sign In
              </button>
              <span className="badge">{selectedProfile.display_name}</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="recovery-key-input">Base32 Recovery Key</label>
              <input
                id="recovery-key-input"
                className="input mono"
                value={recoveryKeyInput}
                onChange={(e) => setRecoveryKeyInput(e.target.value)}
                placeholder="XXXX-XXXX-XXXX-XXXX-…"
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="recover-new-pass">New Master Passphrase (≥ 12 chars)</label>
              <div className="input-with-action">
                <input
                  id="recover-new-pass"
                  type={showPass ? 'text' : 'password'}
                  className="input"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Choose a new passphrase…"
                  minLength={12}
                  required
                />
                <button
                  type="button"
                  className="input-action-btn"
                  aria-label="Toggle passphrase visibility"
                  onClick={() => setShowPass((v) => !v)}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="recover-confirm-pass">Confirm New Passphrase</label>
              <div className="input-with-action">
                <input
                  id="recover-confirm-pass"
                  type={showConfirmPass ? 'text' : 'password'}
                  className="input"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Re-enter your new passphrase…"
                  minLength={12}
                  required
                />
                <button
                  type="button"
                  className="input-action-btn"
                  aria-label="Toggle confirm passphrase visibility"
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
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={!canCreate}>
              <KeyRound size={16} /> Recover & Rotate Keys
            </button>
          </form>
        )}

        {/* ==================== Sign Up / Create Account ==================== */}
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
            <p className="small muted mb-3">
              Inactive profiles auto-delete after 90 days by default (adjustable or disableable in Settings).
            </p>
            <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={!canCreate}>
              <ShieldCheck size={16} /> Create Encrypted Workspace
            </button>
          </form>
        )}

        {/* ==================== Restore Paired Backup into New Profile ==================== */}
        {mode === 'restore' && (
          <form onSubmit={handleCreateAndRestore}>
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
            <div className="grid-2 mb-3">
              <button type="button" className="btn btn-sm" onClick={handleInspectFile} disabled={busy}>
                <FileJson size={15} /> 1. Choose Backup (.json)
              </button>
              <button type="button" className="btn btn-sm" onClick={handlePickStorageZip} disabled={busy}>
                <HardDrive size={15} /> 2. Storage ZIP (Optional)
              </button>
            </div>
            {(selectedBackupName || selectedZipName) && (
              <div className="small muted mb-3">
                {selectedBackupName && <div>Backup JSON: <strong className="mono">{selectedBackupName}</strong></div>}
                {selectedZipName && <div>Storage ZIP: <strong className="mono">{selectedZipName}</strong></div>}
              </div>
            )}
            {preview && (
              <div className="banner banner-info mb-3" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                <strong>{preview.summary_message}</strong>
                <span className="small">
                  Source v{preview.source_version} → Target v{preview.target_version} · {preview.collection_diffs.length} difference(s)
                </span>
              </div>
            )}
            <div className="grid-2">
              <div className="field">
                <label className="field-label">New Workspace Name</label>
                <input className="input" value={wsName} onChange={(e) => setWsName(e.target.value)} required />
              </div>
              <div className="field">
                <label className="field-label">Your Name</label>
                <input className="input" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="e.g., Alex Morgan" required />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label className="field-label" htmlFor="restore-passphrase">New Master Passphrase</label>
                <input
                  id="restore-passphrase"
                  type="password"
                  className="input"
                  minLength={12}
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="≥ 12 characters…"
                  required
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="restore-confirm-passphrase">Confirm Passphrase</label>
                <input
                  id="restore-confirm-passphrase"
                  type="password"
                  className="input"
                  minLength={12}
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Re-enter passphrase…"
                  required
                />
              </div>
            </div>
            {passMismatch && (
              <span className="small" role="alert" style={{ color: 'var(--danger)', fontWeight: 600 }}>
                Passphrases do not match.
              </span>
            )}
            <button type="submit" className="btn btn-primary mt-2" style={{ width: '100%' }} disabled={!canRestoreCreate}>
              <ArchiveRestore size={16} /> Create Account & Restore Backup
            </button>
          </form>
        )}
      </div>

      {deleteTarget && (
        <ModalDialog
          title={`Delete Account: ${deleteTarget.display_name}`}
          subtitle="Permanent local data removal — this action cannot be undone."
          size="sm"
          onClose={() => {
            setDeleteTarget(null);
            setDeleteConfirmed(false);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteConfirmed(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={!deleteConfirmed || busy}
                onClick={handleConfirmDeleteProfile}
              >
                <Trash2 size={14} /> Permanently Delete Account
              </button>
            </>
          }
        >
          <div className="banner banner-danger mb-3">
            <AlertTriangle size={16} />
            <span className="small">
              This permanently destroys this profile&apos;s encrypted SQLCipher database (<code>workspace.db</code>),
              vault header (<code>vault.json</code>), attached files (<code>storage/</code>), and OS Keychain API keys.
              Encrypted data cannot be recovered without your passphrase or recovery key (or a separate backup file).
            </span>
          </div>
          <label className="flex-row small" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={deleteConfirmed}
              onChange={(e) => setDeleteConfirmed(e.target.checked)}
            />
            <span>I understand all local data for <strong>{deleteTarget.display_name}</strong> will be permanently deleted.</span>
          </label>
        </ModalDialog>
      )}
    </div>
  );
};
