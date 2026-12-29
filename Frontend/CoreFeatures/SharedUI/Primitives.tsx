import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Eye,
  FileText,
  HardDrive,
  HelpCircle,
  Link2,
  Paperclip,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { getBridge, ipcInvoke } from '../../src/ipc/client';
import type {
  DropdownOption,
  EvidenceFileMeta,
  EvidencePreviewResult,
  StorageLinkStatus,
} from '../../src/types';
import { formatBytes } from '../../src/types';

export const OfflineImageSlot: React.FC<{
  filename: string;
  fallbackSvg: string;
  alt: string;
  className?: string;
  height?: number;
}> = ({ filename, fallbackSvg, alt, className, height = 110 }) => {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <img
        src={`./assets/svg/${fallbackSvg}`}
        alt={alt}
        className={className}
        style={{ height, objectFit: 'contain', color: 'var(--accent)' }}
      />
    );
  }
  return (
    <img
      src={`./assets/images/${filename}`}
      alt={alt}
      className={className}
      style={{ height, objectFit: 'cover', borderRadius: 'var(--radius-md)' }}
      onError={() => setFailed(true)}
    />
  );
};

export const StaticHint: React.FC<{ tip: string; inline?: string }> = ({ tip, inline }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
    <span title={tip} aria-label={tip} style={{ color: 'var(--text-muted)', display: 'inline-flex', cursor: 'help' }}>
      <HelpCircle size={14} />
    </span>
    {inline && <span className="hint-text">{inline}</span>}
  </span>
);

/** Centered popup modal window with overlay scrim, Escape close, focus trapping, and focus return. */
export const ModalDialog: React.FC<{
  title: string;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  ariaLabel?: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, subtitle, size = 'md', ariaLabel, onClose, footer, children }) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const container = dialogRef.current;
    const body = bodyRef.current;
    if (container) {
      const alreadyInside =
        document.activeElement &&
        container.contains(document.activeElement) &&
        document.activeElement !== container;
      if (!alreadyInside) {
        const formSelector =
          'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const firstFocusable =
          body?.querySelector<HTMLElement>(formSelector) ??
          container.querySelector<HTMLElement>(formSelector);
        (firstFocusable ?? container).focus();
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      if (previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
  }, []);

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel ?? title}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`modal-window modal-${size}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 19 }}>{title}</h2>
            {subtitle && (
              <p className="muted small" style={{ margin: '3px 0 0' }}>
                {subtitle}
              </p>
            )}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>
        <div ref={bodyRef} className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
};

/** Horizontal scrollable header sub-tab / filter pill bar. */
export interface FilterBarItem {
  id: string;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export const HeaderFilterBar: React.FC<{
  items: FilterBarItem[];
  activeId: string;
  onSelect: (id: string) => void;
  ariaLabel?: string;
  rightSlot?: React.ReactNode;
}> = ({ items, activeId, onSelect, ariaLabel = 'View filters', rightSlot }) => (
  <div className="header-filter-bar" role="tablist" aria-label={ariaLabel}>
    <div className="header-filter-pills">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={activeId === item.id}
          className={`filter-pill ${activeId === item.id ? 'active' : ''}`}
          onClick={() => onSelect(item.id)}
        >
          {item.icon}
          <span>{item.label}</span>
          {item.count !== undefined && <span className="filter-pill-count">{item.count}</span>}
        </button>
      ))}
    </div>
    {rightSlot && <div className="flex-row" style={{ flexShrink: 0 }}>{rightSlot}</div>}
  </div>
);

export const SelectWithManage: React.FC<{
  label: string;
  category: string;
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  onManage: (category: string) => void;
  placeholder?: string;
  disabled?: boolean;
}> = ({ label, category, value, options, onChange, onManage, placeholder, disabled }) => {
  const activeOpts = options.filter((o) => o.category === category && o.is_active);
  return (
    <div className="field">
      <div className="field-label">
        <span>{label}</span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => onManage(category)}
          disabled={disabled}
          title={`Manage ${label} options`}
        >
          <Settings2 size={13} /> Manage options…
        </button>
      </div>
      <select
        className="select"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {activeOpts.map((opt) => (
          <option key={opt.id} value={opt.value}>
            {opt.label}
          </option>
        ))}
        {value && !activeOpts.some((o) => o.value === value) && (
          <option value={value}>{value}</option>
        )}
      </select>
    </div>
  );
};

export const EmptyState: React.FC<{
  svg: string;
  imageFile?: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ svg, imageFile, title, description, action }) => (
  <div
    className="card"
    style={{
      textAlign: 'center',
      padding: '36px 24px',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 10,
    }}
  >
    {imageFile ? (
      <OfflineImageSlot filename={imageFile} fallbackSvg={svg} alt={title} height={110} />
    ) : (
      <img src={`./assets/svg/${svg}`} alt={title} style={{ height: 104, opacity: 0.85 }} />
    )}
    <h3 style={{ margin: 0 }}>{title}</h3>
    <p className="muted" style={{ margin: 0, maxWidth: 420 }}>
      {description}
    </p>
    {action && <div className="mt-2">{action}</div>}
  </div>
);

export const ProgressBar: React.FC<{ value: number; color?: string; label?: string }> = ({
  value,
  color,
  label,
}) => {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div style={{ width: '100%' }}>
      {label && (
        <div className="flex-between small muted" style={{ marginBottom: 4 }}>
          <span>{label}</span>
          <span className="tabular">{clamped}%</span>
        </div>
      )}
      <div className="progress-track" role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100}>
        <div
          className="progress-fill"
          style={{ width: `${clamped}%`, background: color ?? 'var(--accent)' }}
        />
      </div>
    </div>
  );
};

/** Safe opener for either `https://` URLs or `storage://<uuid>` local evidence files. */
export async function openEvidenceTarget(ref: string, onError?: (msg: string) => void): Promise<void> {
  const trimmed = ref.trim();
  if (!trimmed) return;
  const bridge = getBridge();
  if (trimmed.startsWith('storage://')) {
    const fileId = trimmed.slice('storage://'.length);
    if (bridge?.openEvidenceExternal) {
      const resp = await bridge.openEvidenceExternal(fileId);
      if (!resp.ok) onError?.(resp.error?.message ?? 'Could not open local evidence file.');
    }
    return;
  }
  if (bridge?.openExternalUrl) {
    const resp = await bridge.openExternalUrl(trimmed);
    if (!resp.ok) onError?.(resp.error ?? 'Could not open external URL.');
  } else {
    window.open(trimmed, '_blank', 'noreferrer');
  }
}

export const EvidencePreviewModal: React.FC<{
  fileId: string;
  onClose: () => void;
  onError: (msg: string) => void;
}> = ({ fileId, onClose, onError }) => {
  const [preview, setPreview] = useState<EvidencePreviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const onCloseRef = useRef(onClose);
  const onErrorRef = useRef(onError);
  onCloseRef.current = onClose;
  onErrorRef.current = onError;

  useEffect(() => {
    setLoading(true);
    ipcInvoke<EvidencePreviewResult>('storage.preview', { file_id: fileId })
      .then(setPreview)
      .catch((err: unknown) => {
        onErrorRef.current((err as { message?: string })?.message ?? 'Could not preview evidence file.');
        onCloseRef.current();
      })
      .finally(() => setLoading(false));
  }, [fileId]);

  return (
    <ModalDialog
      title={preview?.meta.display_name ?? 'Evidence Preview'}
      subtitle={
        preview
          ? `${preview.meta.mime_type} · ${formatBytes(preview.meta.size_bytes)} · SHA-256 ${preview.meta.sha256_hex.slice(0, 12)}…`
          : 'Verifying SHA-256 integrity…'
      }
      size="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Close</button>
          {preview && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openEvidenceTarget(`storage://${preview.meta.id}`, onError)}
            >
              <ExternalLink size={14} /> Open in System App
            </button>
          )}
        </>
      }
    >
      {loading ? (
        <p className="muted small">Checking file integrity and preparing safe preview…</p>
      ) : preview?.preview_kind === 'image' && preview.data_url ? (
        <div style={{ textAlign: 'center' }}>
          <img
            src={preview.data_url}
            alt={preview.meta.display_name}
            style={{ maxWidth: '100%', maxHeight: 420, borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}
          />
        </div>
      ) : preview?.preview_kind === 'text' ? (
        <pre
          className="mono small"
          style={{
            background: 'var(--bg-surface-alt)',
            padding: 14,
            borderRadius: 'var(--radius-sm)',
            maxHeight: 420,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            margin: 0,
          }}
        >
          {preview.text_content ?? ''}
        </pre>
      ) : preview ? (
        <div className="card" style={{ background: 'var(--bg-surface-alt)', textAlign: 'center', padding: 28 }}>
          <FileText size={36} color="var(--accent)" />
          <h4 style={{ margin: '10px 0 4px' }}>{preview.meta.display_name}</h4>
          <p className="small muted" style={{ margin: 0 }}>
            Verified by SHA-256 digest. Use <strong>Open in System App</strong> to inspect this document safely.
          </p>
        </div>
      ) : null}
    </ModalDialog>
  );
};

export const EvidenceAttachmentField: React.FC<{
  label?: string;
  value: string;
  onChange: (nextValue: string) => void;
  disabled?: boolean;
  onError: (msg: string) => void;
}> = ({ label = 'Evidence (Web URL or Local File)', value, onChange, disabled, onError }) => {
  const isLocal = value.startsWith('storage://');
  const fileId = isLocal ? value.slice('storage://'.length) : '';
  const [mode, setMode] = useState<'url' | 'file'>(isLocal ? 'file' : 'url');
  const [meta, setMeta] = useState<EvidenceFileMeta | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isLocal && fileId) {
      setMode('file');
      ipcInvoke<EvidenceFileMeta>('storage.get_meta', { file_id: fileId })
        .then(setMeta)
        .catch(() => setMeta(null));
    } else {
      setMeta(null);
    }
  }, [isLocal, fileId]);

  const handleAttach = async () => {
    const bridge = getBridge();
    if (!bridge?.pickAndAttachEvidence) {
      onError('Local file attachment requires the Electron desktop shell.');
      return;
    }
    setBusy(true);
    try {
      const resp = await bridge.pickAndAttachEvidence();
      if (resp.canceled) return;
      if (!resp.ok || !resp.data) {
        onError(resp.error?.message ?? 'Could not attach file.');
        return;
      }
      setMeta(resp.data);
      setMode('file');
      onChange(resp.data.uri);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not attach file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="field">
      <div className="field-label">
        <span>{label}</span>
        <div className="tabs" style={{ padding: 2 }}>
          <button
            type="button"
            className={`tab ${mode === 'url' ? 'active' : ''}`}
            style={{ padding: '3px 8px', fontSize: 12 }}
            onClick={() => setMode('url')}
            disabled={disabled}
          >
            <Link2 size={12} /> Web URL
          </button>
          <button
            type="button"
            className={`tab ${mode === 'file' ? 'active' : ''}`}
            style={{ padding: '3px 8px', fontSize: 12 }}
            onClick={() => setMode('file')}
            disabled={disabled}
          >
            <Paperclip size={12} /> Local File
          </button>
        </div>
      </div>

      {mode === 'url' ? (
        <input
          className="input"
          value={isLocal ? '' : value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          placeholder="https://example.com/project, docs, portfolio, or certificate…"
        />
      ) : isLocal ? (
        <div className="evidence-chip">
          <div style={{ minWidth: 0 }}>
            <div className="flex-row" style={{ gap: 6 }}>
              <FileText size={15} color="var(--accent)" />
              <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {meta?.display_name ?? `Local File (${fileId.slice(0, 8)}…)`}
              </strong>
            </div>
            <div className="small muted tabular">
              {meta ? `${meta.extension.toUpperCase()} · ${formatBytes(meta.size_bytes)} · SHA-256 ${meta.sha256_hex.slice(0, 10)}…` : 'Stored inside private workspace Storage/'}
            </div>
          </div>
          <div className="row-actions" style={{ flexShrink: 0 }}>
            <button type="button" className="btn btn-sm" onClick={() => setPreviewOpen(true)} title="Preview file">
              <Eye size={13} /> Preview
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEvidenceTarget(value, onError)} title="Open file">
              <ExternalLink size={13} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={disabled}
              onClick={() => {
                setMeta(null);
                onChange('');
              }}
              title="Detach file"
            >
              <Trash2 size={13} color="var(--danger)" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-row">
          <button type="button" className="btn" disabled={disabled || busy} onClick={handleAttach}>
            <Paperclip size={14} /> {busy ? 'Validating & storing…' : 'Attach Local File…'}
          </button>
          <span className="hint-text">PDF, DOC/DOCX, PNG/JPG/WEBP, TXT/MD · max 25 MiB · SHA-256 verified</span>
        </div>
      )}

      {previewOpen && fileId && (
        <EvidencePreviewModal fileId={fileId} onClose={() => setPreviewOpen(false)} onError={onError} />
      )}
    </div>
  );
};

export const PairedBackupNotice: React.FC<{
  status?: StorageLinkStatus | null;
  mode?: 'export' | 'import';
}> = ({ status, mode = 'export' }) => {
  const hasMissing = (status?.missing_file_ids?.length ?? 0) > 0;
  return (
    <div
      className={`banner ${hasMissing ? 'banner-warning' : 'banner-info'}`}
      style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}
    >
      <div className="flex-row">
        {hasMissing ? <AlertTriangle size={16} /> : <HardDrive size={16} />}
        <strong>
          Always {mode === 'export' ? 'export' : 'import'} BOTH the Database (.json) AND Evidence Storage (.zip) together
        </strong>
      </div>
      <div className="small">
        {mode === 'export'
          ? 'Your Database JSON holds records and storage:// links, while the Storage .zip holds your attached PDFs, images, docs, and notes. Keep both files paired in the same folder.'
          : 'Restore your Database JSON first, then import the matching Storage .zip so every Skill, Learning History, and Rubric evidence link stays intact.'}
      </div>
      {status && (
        <div className="flex-row small tabular" style={{ marginTop: 2 }}>
          <span className="badge"><ShieldCheck size={11} /> {status.stored_file_count} file(s) ({formatBytes(status.total_bytes)})</span>
          <span className="badge">{status.linked_skills} skill link(s)</span>
          <span className="badge">{status.linked_learning} learning link(s)</span>
          <span className="badge">{status.linked_rubrics} rubric link(s)</span>
          {hasMissing && (
            <span className="badge badge-danger">{status.missing_file_ids.length} missing file(s) — import Storage .zip</span>
          )}
        </div>
      )}
    </div>
  );
};
