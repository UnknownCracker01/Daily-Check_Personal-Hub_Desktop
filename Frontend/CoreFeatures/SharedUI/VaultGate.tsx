import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  ArrowLeft,
  Check,
  Copy,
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

/** Module-level secret input with eye-icon Show/Hide toggle (stable identity preserves focus). */
const SecretInput: React.FC<{
  id: string;
  value: string;
  onChange: (val: string) => void;
  visible: boolean;
  onToggleVisible: () => void;
  showLabel: string;
  hideLabel: string;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  required?: boolean;
  minLength?: number;
  ariaInvalid?: boolean;
  disabled?: boolean;
  autoComplete?: string;
}> = ({
  id,
  value,
  onChange,
  visible,
  onToggleVisible,
  showLabel,
  hideLabel,
  placeholder,
  className = 'input',
  autoFocus,
  required,
  minLength,
  ariaInvalid,
  disabled,
  autoComplete = 'off',
}) => (
  <div className="input-with-action">
    <input
      id={id}
      type={visible ? 'text' : 'password'}
      className={className}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoFocus={autoFocus}
      required={required}
      minLength={minLength}
      aria-invalid={ariaInvalid}
      disabled={disabled}
      autoComplete={autoComplete}
    />
    <button
      type="button"
      className="input-action-btn"
      aria-label={visible ? hideLabel : showLabel}
      aria-pressed={visible}
      title={visible ? hideLabel : showLabel}
      disabled={disabled}
      onClick={onToggleVisible}
    >
      {visible ? <EyeOff size={16} /> : <Eye size={16} />}
    </button>
  </div>
);

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  try {
    ta.select();
    return typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
  } catch {
    return false;
  } finally {
    document.body.removeChild(ta);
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
  const [showRecoveryKey, setShowRecoveryKey] = useState(false);
  const [oneTimeKey, setOneTimeKey] = useState<string | null>(null);
  const [keyConfirmed, setKeyConfirmed] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Restore into new profile state (native file pickers only — zero raw JSON textareas)
  const [backupPass, setBackupPass] = useState('');
  const [showBackupPass, setShowBackupPass] = useState(false);
  const [selectedBackupName, setSelectedBackupName] = useState<string | null>(null);
  const [backupFileToken, setBackupFileToken] = useState<string | null>(null);
  const [selectedZipName, setSelectedZipName] = useState<string | null>(null);
  const [zipFileToken, setZipFileToken] = useState<string | null>(null);
  const [preview, setPreview] = useState<(MigrationPreview & { storage_status?: StorageLinkStatus }) | null>(null);

  // Delete profile modal state (requires profile passphrase OR recovery key)
  const [deleteTarget, setDeleteTarget] = useState<ProfileStatusView | null>(null);
  const [deleteAuthMode, setDeleteAuthMode] = useState<'passphrase' | 'recovery_key'>('passphrase');
  const [deleteSecret, setDeleteSecret] = useState('');
  const [showDeleteSecret, setShowDeleteSecret] = useState(false);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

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
    setShowRecoveryKey(false);
    setShowBackupPass(false);
  };

  const closeDeleteModal = () => {
    setDeleteTarget(null);
    setDeleteAuthMode('passphrase');
    setDeleteSecret('');
    setShowDeleteSecret(false);
    setDeleteConfirmed(false);
    setDeleteError(null);
  };

  const handleCopyRecoveryKey = async () => {
    if (!oneTimeKey) return;
    await copyTextToClipboard(oneTimeKey);
    setKeyCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setKeyCopied(false);
    }, 2000);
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
      setKeyCopied(false);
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
      setKeyCopied(false);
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
      setKeyCopied(false);
      setOneTimeKey(res.data.recovery_key_once);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not restore backup into a new profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteProfile = async () => {
    if (!deleteTarget || !deleteConfirmed || !deleteSecret.trim()) return;
    setBusy(true);
    setDeleteError(null);
    try {
      await ipcInvoke('vault.delete_profile', {
        workspace_id: deleteTarget.workspace_id,
        confirm_delete: true,
        ...(deleteAuthMode === 'passphrase'
          ? { passphrase: deleteSecret }
          : { recovery_key: deleteSecret }),
      });
      if (selectedProfileId === deleteTarget.workspace_id) {
        setSelectedProfileId(null);
      }
      closeDeleteModal();
      onUnlocked();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message ?? 'Could not verify credentials or delete account.';
      setDeleteError(msg);
      onError(msg);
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
            className="card"
            style={{
              background: 'var(--bg-surface-alt)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              padding: '12px 14px',
            }}
          >
            <div
              className="mono"
              style={{
                flex: 1,
                textAlign: 'center',
                fontSize: 15.5,
                letterSpacing: '0.06em',
                userSelect: 'all',
                wordBreak: 'break-word',
              }}
            >
              {oneTimeKey}
            </div>
            <button
              type="button"
              className={`btn btn-sm ${keyCopied ? 'btn-primary' : ''}`}
              onClick={handleCopyRecoveryKey}
              aria-label={keyCopied ? 'Recovery key copied' : 'Copy recovery key'}
            >
              {keyCopied ? (
                <>
                  <Check size={14} /> Copied!
                </>
              ) : (
                <>
                  <Copy size={14} /> Copy
                </>
              )}
            </button>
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
                          setDeleteAuthMode('passphrase');
                          setDeleteSecret('');
                          setShowDeleteSecret(false);
                          setDeleteConfirmed(false);
                          setDeleteError(null);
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
              <SecretInput
                id="unlock-passphrase"
                autoFocus
                value={passphrase}
                onChange={setPassphrase}
                visible={showPass}
                onToggleVisible={() => setShowPass((v) => !v)}
                showLabel="Show passphrase"
                hideLabel="Hide passphrase"
                placeholder="Enter your workspace passphrase…"
                required
              />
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
              <SecretInput
                id="recovery-key-input"
                className="input mono"
                value={recoveryKeyInput}
                onChange={setRecoveryKeyInput}
                visible={showRecoveryKey}
                onToggleVisible={() => setShowRecoveryKey((v) => !v)}
                showLabel="Show recovery key"
                hideLabel="Hide recovery key"
                placeholder="XXXX-XXXX-XXXX-XXXX-…"
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="recover-new-pass">New Master Passphrase (≥ 12 chars)</label>
              <SecretInput
                id="recover-new-pass"
                value={passphrase}
                onChange={setPassphrase}
                visible={showPass}
                onToggleVisible={() => setShowPass((v) => !v)}
                showLabel="Show new passphrase"
                hideLabel="Hide new passphrase"
                placeholder="Choose a new passphrase…"
                minLength={12}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="recover-confirm-pass">Confirm New Passphrase</label>
              <SecretInput
                id="recover-confirm-pass"
                value={confirmPassphrase}
                onChange={setConfirmPassphrase}
                visible={showConfirmPass}
                onToggleVisible={() => setShowConfirmPass((v) => !v)}
                showLabel="Show confirm passphrase"
                hideLabel="Hide confirm passphrase"
                placeholder="Re-enter your new passphrase…"
                minLength={12}
                required
              />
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
              <SecretInput
                id="create-passphrase"
                value={passphrase}
                onChange={setPassphrase}
                visible={showPass}
                onToggleVisible={() => setShowPass((v) => !v)}
                showLabel="Show passphrase"
                hideLabel="Hide passphrase"
                placeholder="Choose a strong 12+ character passphrase…"
                minLength={12}
                required
              />
              {passTooShort && (
                <span className="small" role="alert" style={{ color: 'var(--danger)' }}>
                  Passphrase must be at least 12 characters ({passphrase.length}/12).
                </span>
              )}
            </div>
            <div className="field">
              <label className="field-label" htmlFor="confirm-passphrase">Confirm Passphrase</label>
              <SecretInput
                id="confirm-passphrase"
                value={confirmPassphrase}
                onChange={setConfirmPassphrase}
                visible={showConfirmPass}
                onToggleVisible={() => setShowConfirmPass((v) => !v)}
                showLabel="Show confirm passphrase"
                hideLabel="Hide confirm passphrase"
                placeholder="Re-enter your passphrase to confirm…"
                minLength={12}
                ariaInvalid={passMismatch}
                required
              />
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
              <label className="field-label" htmlFor="restore-backup-pass">Backup Passphrase (optional, if encrypted)</label>
              <SecretInput
                id="restore-backup-pass"
                value={backupPass}
                onChange={setBackupPass}
                visible={showBackupPass}
                onToggleVisible={() => setShowBackupPass((v) => !v)}
                showLabel="Show backup passphrase"
                hideLabel="Hide backup passphrase"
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
                <SecretInput
                  id="restore-passphrase"
                  minLength={12}
                  value={passphrase}
                  onChange={setPassphrase}
                  visible={showPass}
                  onToggleVisible={() => setShowPass((v) => !v)}
                  showLabel="Show passphrase"
                  hideLabel="Hide passphrase"
                  placeholder="≥ 12 characters…"
                  required
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="restore-confirm-passphrase">Confirm Passphrase</label>
                <SecretInput
                  id="restore-confirm-passphrase"
                  minLength={12}
                  value={confirmPassphrase}
                  onChange={setConfirmPassphrase}
                  visible={showConfirmPass}
                  onToggleVisible={() => setShowConfirmPass((v) => !v)}
                  showLabel="Show confirm passphrase"
                  hideLabel="Hide confirm passphrase"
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
          subtitle="Verify ownership with this profile's passphrase or Recovery Key before permanent removal."
          size="sm"
          onClose={closeDeleteModal}
          footer={
            <>
              <button type="button" className="btn" onClick={closeDeleteModal}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={!deleteConfirmed || !deleteSecret.trim() || busy}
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
              This action cannot be undone.
            </span>
          </div>

          <div className="tabs mb-3" style={{ width: '100%' }}>
            <button
              type="button"
              className={`tab ${deleteAuthMode === 'passphrase' ? 'active' : ''}`}
              onClick={() => {
                setDeleteAuthMode('passphrase');
                setDeleteSecret('');
                setDeleteError(null);
              }}
            >
              <Lock size={13} /> Verify with Passphrase
            </button>
            <button
              type="button"
              className={`tab ${deleteAuthMode === 'recovery_key' ? 'active' : ''}`}
              onClick={() => {
                setDeleteAuthMode('recovery_key');
                setDeleteSecret('');
                setDeleteError(null);
              }}
            >
              <KeyRound size={13} /> Verify with Recovery Key
            </button>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="delete-profile-secret">
              {deleteAuthMode === 'passphrase'
                ? `Master Passphrase for ${deleteTarget.display_name}`
                : `Base32 Recovery Key for ${deleteTarget.display_name}`}
            </label>
            <SecretInput
              id="delete-profile-secret"
              className={deleteAuthMode === 'recovery_key' ? 'input mono' : 'input'}
              value={deleteSecret}
              onChange={(val) => {
                setDeleteSecret(val);
                if (deleteError) setDeleteError(null);
              }}
              visible={showDeleteSecret}
              onToggleVisible={() => setShowDeleteSecret((v) => !v)}
              showLabel="Show delete verification secret"
              hideLabel="Hide delete verification secret"
              placeholder={
                deleteAuthMode === 'passphrase'
                  ? 'Enter this profile’s passphrase…'
                  : 'XXXX-XXXX-XXXX-XXXX-…'
              }
              required
            />
          </div>

          {deleteError && (
            <div className="banner banner-danger mb-3" role="alert">
              <span className="small">{deleteError}</span>
            </div>
          )}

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
