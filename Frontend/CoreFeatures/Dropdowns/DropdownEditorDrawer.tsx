import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  GitMerge,
  Link2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
} from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { DropdownOption } from '../../src/types';
import { ModalDialog } from '../SharedUI/Primitives';

export const CATEGORY_LABELS: Record<string, string> = {
  area: 'Task Area',
  task_type: 'Task Type',
  priority: 'Priority',
  status: 'Task Status',
  energy_level: 'Energy Level',
  preferred_time: 'Preferred Time',
  skill_category: 'Skill Category',
  skill_status: 'Skill Status',
  mood: 'Diary Mood',
  learning_activity_type: 'Activity Type',
  resource_type: 'Resource Type',
  learning_mode: 'Learning Mode',
  event_category: 'Event Category',
};

export interface DropdownPageGroup {
  page: string;
  categories: string[];
}

export const DROPDOWN_PAGE_GROUPS: DropdownPageGroup[] = [
  {
    page: 'Task Manager',
    categories: ['area', 'task_type', 'priority', 'status', 'energy_level', 'preferred_time'],
  },
  {
    page: 'Skills',
    categories: ['skill_category', 'skill_status', 'priority'],
  },
  {
    page: 'Learning History',
    categories: ['learning_activity_type', 'resource_type', 'learning_mode'],
  },
  {
    page: 'Diary',
    categories: ['mood'],
  },
  {
    page: 'Planners',
    categories: ['event_category'],
  },
];

/** Authoritative list of every page where each dropdown category is displayed or edited. */
export const CATEGORY_SYNCED_PAGES: Record<string, string[]> = {
  area: ['Task Manager', 'Overview', 'Analytics & Reviews'],
  task_type: ['Task Manager'],
  priority: ['Task Manager', 'Skills', 'Overview', 'Analytics & Reviews'],
  status: ['Task Manager', 'Overview', 'Diary', 'Planners', 'Roadmap', 'Analytics & Reviews'],
  energy_level: ['Task Manager'],
  preferred_time: ['Task Manager'],
  skill_category: ['Skills', 'Analytics & Reviews'],
  skill_status: ['Skills'],
  mood: ['Diary', 'Analytics & Reviews'],
  learning_activity_type: ['Learning History', 'Diary'],
  resource_type: ['Learning History'],
  learning_mode: ['Learning History'],
  event_category: ['Planners', 'Overview', 'Diary'],
};

const COLOR_TOKENS = ['accent', 'success', 'warning', 'danger', 'muted', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5'];

export function getSyncedOtherPages(category: string, currentPage?: string): string[] {
  const all = CATEGORY_SYNCED_PAGES[category] ?? [];
  if (all.length <= 1) return [];
  if (!currentPage) return all;
  return all.filter((p) => p !== currentPage);
}

const SyncedPagesNotice: React.FC<{ category: string; currentPage?: string }> = ({
  category,
  currentPage,
}) => {
  const others = getSyncedOtherPages(category, currentPage);
  if (others.length === 0) return null;
  return (
    <div className="banner banner-info mb-3" style={{ padding: '8px 12px' }}>
      <span className="flex-row small" style={{ gap: 6 }}>
        <RefreshCw size={14} />
        <span>
          <strong>Synced with: {others.join(', ')}</strong> — edits, renames, and disables auto-sync everywhere immediately.
        </span>
      </span>
    </div>
  );
};

const DropdownCategoryManager: React.FC<{
  category: string;
  currentPage?: string;
  options: DropdownOption[];
  writeFrozen?: boolean;
  onChanged: () => void;
  onError: (msg: string) => void;
}> = ({ category, currentPage, options, writeFrozen = false, onChanged, onError }) => {
  const catOptions = useMemo(
    () =>
      options
        .filter((o) => o.category === category)
        .sort((a, b) => a.sort_order - b.sort_order),
    [options, category],
  );

  const [newLabel, setNewLabel] = useState('');
  const [newColor, setNewColor] = useState('accent');
  const [inlineError, setInlineError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editColor, setEditColor] = useState('accent');

  const [deletingOpt, setDeletingOpt] = useState<DropdownOption | null>(null);
  const [reassignTarget, setReassignTarget] = useState('');

  const [mergeFrom, setMergeFrom] = useState('');
  const [mergeTo, setMergeTo] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabel.trim();
    if (!trimmed) return;
    setInlineError(null);

    const existing = catOptions.find(
      (o) => o.value.toLowerCase() === trimmed.toLowerCase() || o.label.toLowerCase() === trimmed.toLowerCase(),
    );
    if (existing) {
      const kind = existing.is_preset ? 'default preset' : 'custom';
      const hint = existing.is_active
        ? 'Choose a different name or edit the existing option.'
        : 'It is currently disabled — toggle it back on instead of adding a duplicate.';
      const msg = `"${existing.label}" already exists in ${CATEGORY_LABELS[category] ?? category} (${kind}). ${hint}`;
      setInlineError(msg);
      return;
    }

    try {
      await ipcInvoke('dropdowns.add', {
        category,
        value: trimmed,
        label: trimmed,
        color_token: newColor,
      });
      setNewLabel('');
      setInlineError(null);
      onChanged();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message ?? 'Could not add option.';
      setInlineError(msg);
      onError(msg);
    }
  };

  const startRename = (opt: DropdownOption) => {
    setInlineError(null);
    setEditingId(opt.id);
    setEditLabel(opt.label);
    setEditColor(opt.color_token || 'accent');
  };

  const commitRename = async (opt: DropdownOption) => {
    const trimmed = editLabel.trim();
    if (!trimmed) {
      setInlineError('Option label cannot be empty.');
      return;
    }
    try {
      await ipcInvoke('dropdowns.rename', {
        id: opt.id,
        label: trimmed,
        color_token: editColor,
      });
      setEditingId(null);
      setInlineError(null);
      onChanged();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message ?? 'Could not rename option.';
      setInlineError(msg);
      onError(msg);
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
      onError((err as { message?: string })?.message ?? 'Could not reorder options.');
    }
  };

  const handleToggle = async (opt: DropdownOption) => {
    setInlineError(null);
    try {
      await ipcInvoke('dropdowns.toggle_active', { id: opt.id, is_active: !opt.is_active });
      onChanged();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not update option status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingOpt) return;
    if (deletingOpt.is_preset) {
      setInlineError('Default preset options cannot be permanently deleted — disable or rename them instead.');
      setDeletingOpt(null);
      return;
    }
    try {
      await ipcInvoke('dropdowns.delete', {
        id: deletingOpt.id,
        reassign_to: deletingOpt.usage_count > 0 ? reassignTarget : undefined,
      });
      setDeletingOpt(null);
      setReassignTarget('');
      setInlineError(null);
      onChanged();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message ?? 'Could not delete option.';
      setInlineError(msg);
      onError(msg);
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

  const replacementsForDelete = deletingOpt
    ? catOptions.filter((o) => o.id !== deletingOpt.id && o.is_active)
    : [];

  return (
    <div>
      <SyncedPagesNotice category={category} currentPage={currentPage} />

      {inlineError && (
        <div className="banner banner-warning" role="alert">
          <span className="flex-row small">
            <AlertTriangle size={15} /> {inlineError}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInlineError(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      <div className="small muted mb-3 flex-row">
        <Lock size={13} />
        <span>
          <strong>Preset</strong> options can be renamed, restyled, reordered, or disabled/re-enabled — never permanently deleted.
          Only <strong>Custom</strong> options can be destroyed.
        </span>
      </div>

      <form onSubmit={handleAdd} className="flex-row mb-4">
        <input
          className="input"
          style={{ flex: 1, minWidth: 180 }}
          value={newLabel}
          onChange={(e) => {
            setNewLabel(e.target.value);
            if (inlineError) setInlineError(null);
          }}
          placeholder="Add new custom option (e.g., Research Sprint)…"
          disabled={writeFrozen}
        />
        <select
          className="select"
          style={{ width: 120 }}
          value={newColor}
          onChange={(e) => setNewColor(e.target.value)}
          disabled={writeFrozen}
          aria-label="New option color"
        >
          {COLOR_TOKENS.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <button className="btn btn-primary" type="submit" disabled={writeFrozen || !newLabel.trim()}>
          <Plus size={15} /> Add
        </button>
      </form>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {catOptions.map((opt, idx) => {
          const isEditing = editingId === opt.id;
          return (
            <div
              key={opt.id}
              className="card"
              style={{
                padding: '10px 12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                opacity: opt.is_active ? 1 : 0.62,
                border: '1px solid var(--border-subtle)',
                boxShadow: 'none',
              }}
            >
              {isEditing ? (
                <div className="flex-row" style={{ flex: 1 }}>
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 160 }}
                    value={editLabel}
                    aria-label="Edit option label"
                    onChange={(e) => setEditLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename(opt);
                      } else if (e.key === 'Escape') {
                        setEditingId(null);
                      }
                    }}
                    autoFocus
                  />
                  <select
                    className="select"
                    style={{ width: 112 }}
                    value={editColor}
                    aria-label="Edit option color"
                    onChange={(e) => setEditColor(e.target.value)}
                  >
                    {COLOR_TOKENS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => commitRename(opt)}>
                    <Check size={13} /> Save
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)}>
                    <X size={13} /> Cancel
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <div className="flex-row" style={{ gap: 6 }}>
                      <strong>{opt.label}</strong>
                      <span className={`badge ${opt.is_preset ? 'badge-accent' : 'badge-success'}`}>
                        {opt.is_preset ? 'Preset' : 'Custom'}
                      </span>
                      {!opt.is_active && <span className="badge badge-warning">Disabled</span>}
                    </div>
                    <div className="small muted tabular">
                      Key: <span className="mono">{opt.value}</span> · Used in {opt.usage_count} record(s) · Color: {opt.color_token}
                    </div>
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={writeFrozen || idx === 0}
                      onClick={() => handleMove(idx, -1)}
                      aria-label="Move up"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={writeFrozen || idx === catOptions.length - 1}
                      onClick={() => handleMove(idx, 1)}
                      aria-label="Move down"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={writeFrozen}
                      onClick={() => startRename(opt)}
                    >
                      <Pencil size={12} /> Rename
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={writeFrozen}
                      onClick={() => handleToggle(opt)}
                      title={opt.is_active ? 'Disable option' : 'Re-enable option'}
                      aria-label={opt.is_active ? `Disable ${opt.label}` : `Enable ${opt.label}`}
                    >
                      {opt.is_active ? <ToggleRight size={18} color="var(--success)" /> : <ToggleLeft size={18} />}
                    </button>
                    {!opt.is_preset && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={writeFrozen}
                        onClick={() => {
                          setDeletingOpt(opt);
                          const firstAlt = catOptions.find((o) => o.id !== opt.id && o.is_active);
                          setReassignTarget(firstAlt?.value ?? '');
                        }}
                        title="Delete custom option"
                        aria-label={`Delete ${opt.label}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {deletingOpt && (
        <div className="card mt-3" style={{ background: 'var(--danger-soft)', border: '1px solid var(--danger)' }}>
          <strong className="small">Delete custom option “{deletingOpt.label}”?</strong>
          {deletingOpt.usage_count > 0 ? (
            <div className="mt-2">
              <p className="small" style={{ margin: '0 0 8px' }}>
                This option is used in {deletingOpt.usage_count} record(s). Pick a replacement to safely reassign them before deletion:
              </p>
              <select className="select mb-2" value={reassignTarget} onChange={(e) => setReassignTarget(e.target.value)}>
                <option value="">Select replacement option…</option>
                {replacementsForDelete.map((r) => (
                  <option key={r.id} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>
          ) : (
            <p className="small muted" style={{ margin: '4px 0 8px' }}>No records reference this custom option. It can be safely destroyed.</p>
          )}
          <div className="row-actions">
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={deletingOpt.usage_count > 0 && !reassignTarget}
              onClick={handleConfirmDelete}
            >
              <Trash2 size={13} /> {deletingOpt.usage_count > 0 ? 'Reassign & Delete' : 'Delete Permanently'}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setDeletingOpt(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="card mt-4" style={{ background: 'var(--bg-surface-alt)', boxShadow: 'none' }}>
        <h4 style={{ margin: '0 0 8px' }} className="flex-row">
          <GitMerge size={15} /> Safe Merge & Reassign
        </h4>
        <p className="small muted" style={{ marginTop: 0 }}>
          Moves all records using one option to another across every synced page, then disables the source option safely.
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
          type="button"
          className="btn btn-primary btn-sm mt-2"
          disabled={writeFrozen || !mergeFrom || !mergeTo || mergeFrom === mergeTo}
          onClick={handleMerge}
        >
          <GitMerge size={13} /> Merge & Reassign Records
        </button>
      </div>
    </div>
  );
};

/** Contextual centered modal editor (preserves underlying form state cleanly). */
export const DropdownEditorDrawer: React.FC<{
  category: string;
  options: DropdownOption[];
  writeFrozen?: boolean;
  onClose: () => void;
  onChanged: () => void;
  onError: (msg: string) => void;
}> = ({ category, options, writeFrozen, onClose, onChanged, onError }) => (
  <ModalDialog
    title={`Manage ${CATEGORY_LABELS[category] ?? category} Options`}
    subtitle={`Category key: ${category} · Unsaved fields behind this modal stay intact.`}
    size="lg"
    ariaLabel={`Manage ${category} options`}
    onClose={onClose}
    footer={
      <button type="button" className="btn btn-primary" onClick={onClose}>
        Done
      </button>
    }
  >
    <DropdownCategoryManager
      category={category}
      options={options}
      writeFrozen={writeFrozen}
      onChanged={onChanged}
      onError={onError}
    />
  </ModalDialog>
);

/** Dedicated full-page Dropdown Manager organized cleanly by Page Name with live cross-page sync indicators. */
export const DropdownsScreen: React.FC<{
  options: DropdownOption[];
  writeFrozen: boolean;
  onChanged: () => void;
  onError: (msg: string) => void;
}> = ({ options, writeFrozen, onChanged, onError }) => {
  const pageGroups = useMemo(() => {
    const mappedCats = new Set(DROPDOWN_PAGE_GROUPS.flatMap((g) => g.categories));
    const extras = Array.from(new Set(options.map((o) => o.category))).filter(
      (c) => !mappedCats.has(c),
    );
    if (extras.length === 0) return DROPDOWN_PAGE_GROUPS;
    return [...DROPDOWN_PAGE_GROUPS, { page: 'Custom / Other', categories: extras }];
  }, [options]);

  const [selected, setSelected] = useState<{ page: string; category: string }>({
    page: pageGroups[0]?.page ?? 'Task Manager',
    category: pageGroups[0]?.categories[0] ?? 'area',
  });

  const syncedOthers = getSyncedOtherPages(selected.category, selected.page);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title flex-row">
            <SlidersHorizontal size={22} color="var(--accent)" /> Dropdown Manager
          </h1>
          <p className="page-subtitle">
            Organized by Page Name. Shared dropdowns stay automatically synced everywhere — presets can be renamed or disabled/re-enabled only; custom options can be deleted safely.
          </p>
        </div>
      </div>

      <div className="dropdowns-page-layout">
        <aside className="card dropdowns-page-sidebar" aria-label="Dropdowns grouped by page">
          {pageGroups.map((group) => (
            <div key={group.page} className="dropdowns-page-group">
              <div className="dropdowns-page-title">{group.page}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {group.categories.map((cat) => {
                  const isActive = selected.page === group.page && selected.category === cat;
                  const count = options.filter((o) => o.category === cat).length;
                  const isShared = (CATEGORY_SYNCED_PAGES[cat]?.length ?? 0) > 1;
                  return (
                    <button
                      key={`${group.page}:${cat}`}
                      type="button"
                      className={`dropdowns-cat-item ${isActive ? 'active' : ''}`}
                      aria-current={isActive ? 'true' : undefined}
                      onClick={() => setSelected({ page: group.page, category: cat })}
                    >
                      <span className="flex-row" style={{ gap: 6, minWidth: 0 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {CATEGORY_LABELS[cat] ?? cat}
                        </span>
                        {isShared && (
                          <span title={`Synced with: ${getSyncedOtherPages(cat, group.page).join(', ')}`}>
                            <Link2 size={12} color="var(--accent)" />
                          </span>
                        )}
                      </span>
                      <span className="filter-pill-count">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        <div className="card">
          <div className="flex-between mb-3">
            <div>
              <div className="small muted">{selected.page}</div>
              <h2 className="card-title" style={{ fontSize: 19 }}>
                {CATEGORY_LABELS[selected.category] ?? selected.category}
              </h2>
            </div>
            <div className="flex-row">
              <span className="badge mono">{selected.category}</span>
              {syncedOthers.length > 0 && (
                <span className="badge badge-accent">
                  <RefreshCw size={11} /> Shared ({syncedOthers.length + 1} pages)
                </span>
              )}
            </div>
          </div>

          <DropdownCategoryManager
            category={selected.category}
            currentPage={selected.page}
            options={options}
            writeFrozen={writeFrozen}
            onChanged={onChanged}
            onError={onError}
          />
        </div>
      </div>
    </div>
  );
};
