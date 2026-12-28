import React, { useState } from 'react';
import { HelpCircle, Settings2 } from 'lucide-react';
import type { DropdownOption } from '../../src/types';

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
