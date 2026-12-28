import React, { useState } from 'react';
import { ArrowDown, ArrowUp, GitMerge, Plus, ToggleLeft, ToggleRight, X } from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { DropdownOption } from '../../src/types';

export const DropdownEditorDrawer: React.FC<{
  category: string;
  options: DropdownOption[];
  onClose: () => void;
  onChanged: () => void;
  onError: (msg: string) => void;
}> = ({ category, options, onClose, onChanged, onError }) => {
  const catOptions = options
    .filter((o) => o.category === category)
    .sort((a, b) => a.sort_order - b.sort_order);

  const [newLabel, setNewLabel] = useState('');
  const [mergeFrom, setMergeFrom] = useState('');
  const [mergeTo, setMergeTo] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    try {
      await ipcInvoke('dropdowns.add', {
        category,
        value: newLabel.trim(),
        label: newLabel.trim(),
        color_token: 'accent',
      });
      setNewLabel('');
      onChanged();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not add option.');
    }
  };

  const handleRename = async (opt: DropdownOption) => {
    const next = window.prompt('Rename option label:', opt.label);
    if (!next || next.trim() === opt.label) return;
    try {
      await ipcInvoke('dropdowns.rename', { id: opt.id, label: next.trim() });
      onChanged();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not rename option.');
    }
  };

  const handleMove = async (idx: number, dir: -1 | 1) => {
    const next = [...catOptions];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    try {
      await ipcInvoke('dropdowns.reorder', { ordered_ids: next.map((o) => o.id) });
      onChanged();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not reorder.');
    }
  };

  const handleToggle = async (opt: DropdownOption) => {
    try {
      await ipcInvoke('dropdowns.toggle_active', { id: opt.id, is_active: !opt.is_active });
      onChanged();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not toggle option.');
    }
  };

  const handleMerge = async () => {
    if (!mergeFrom || !mergeTo || mergeFrom === mergeTo) return;
    try {
      await ipcInvoke('dropdowns.merge', {
        category,
        from_value: mergeFrom,
        to_value: mergeTo,
      });
      setMergeFrom('');
      setMergeTo('');
      onChanged();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Merge failed.');
    }
  };

  return (
    <div className="drawer-overlay" role="dialog" aria-label={`Manage ${category} options`}>
      <div className="drawer">
        <div className="flex-between mb-3">
          <div>
            <h2 style={{ margin: 0 }}>Manage Dropdown Options</h2>
            <p className="muted small" style={{ margin: 0 }}>
              Category: <strong className="mono">{category}</strong> · Unsaved form fields stay intact.
            </p>
          </div>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close editor">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleAdd} className="flex-row mb-4">
          <input
            className="input"
            style={{ flex: 1 }}
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Add new option label (e.g., Research Sprint)…"
          />
          <button className="btn btn-primary" type="submit">
            <Plus size={15} /> Add
          </button>
        </form>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {catOptions.map((opt, idx) => (
            <div
              key={opt.id}
              className="card"
              style={{
                padding: '10px 12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                opacity: opt.is_active ? 1 : 0.6,
              }}
            >
              <div>
                <strong>{opt.label}</strong>
                <div className="small muted tabular">
                  Used in {opt.usage_count} record(s) {opt.is_preset ? '· Preset' : '· Custom'}
                </div>
              </div>
              <div className="row-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => handleMove(idx, -1)} aria-label="Move up">
                  <ArrowUp size={13} />
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => handleMove(idx, 1)} aria-label="Move down">
                  <ArrowDown size={13} />
                </button>
                <button className="btn btn-sm" onClick={() => handleRename(opt)}>
                  Rename
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => handleToggle(opt)} title={opt.is_active ? 'Disable' : 'Restore'}>
                  {opt.is_active ? <ToggleRight size={17} color="var(--success)" /> : <ToggleLeft size={17} />}
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="card mt-4" style={{ background: 'var(--bg-surface-alt)' }}>
          <h4 style={{ margin: '0 0 8px' }} className="flex-row">
            <GitMerge size={15} /> Safe Merge & Reassign
          </h4>
          <p className="small muted" style={{ marginTop: 0 }}>
            Moves all records using one option to another, then disables the old option.
          </p>
          <div className="grid-2">
            <select className="select" value={mergeFrom} onChange={(e) => setMergeFrom(e.target.value)}>
              <option value="">From option…</option>
              {catOptions.map((o) => (
                <option key={o.id} value={o.value}>{o.label} ({o.usage_count})</option>
              ))}
            </select>
            <select className="select" value={mergeTo} onChange={(e) => setMergeTo(e.target.value)}>
              <option value="">Into option…</option>
              {catOptions.filter((o) => o.is_active && o.value !== mergeFrom).map((o) => (
                <option key={o.id} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          <button
            className="btn btn-primary btn-sm mt-2"
            disabled={!mergeFrom || !mergeTo || mergeFrom === mergeTo}
            onClick={handleMerge}
          >
            <GitMerge size={13} /> Merge & Reassign Records
          </button>
        </div>
      </div>
    </div>
  );
};
