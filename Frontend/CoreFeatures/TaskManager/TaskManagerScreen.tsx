import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Copy,
  GanttChart,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type {
  CascadeMoveItem,
  DropdownOption,
  SkillRecord,
  TaskRecord,
} from '../../src/types';
import { formatMinutes, resolveOptionLabel, todayIso } from '../../src/types';
import {
  EmptyState,
  HeaderFilterBar,
  ModalDialog,
  ProgressBar,
  SelectWithManage,
  StaticHint,
} from '../SharedUI/Primitives';

interface TaskFormState {
  id?: string;
  task_name: string;
  task_kind: 'core' | 'child_daily' | 'independent_daily';
  parent_task_id: string;
  skill_id: string;
  area: string;
  task_type: string;
  priority: string;
  status: string;
  start_date: string;
  due_date: string;
  estimated_minutes: number;
  actual_minutes: number;
  progress_pct: number;
  energy_level: string;
  preferred_time: string;
  next_action: string;
  depends_on_id: string;
  depends_lag_days: number;
  notes: string;
}

const emptyForm = (overrides?: Partial<TaskFormState>): TaskFormState => ({
  task_name: '',
  task_kind: 'independent_daily',
  parent_task_id: '',
  skill_id: '',
  area: 'Work',
  task_type: 'Deliverable',
  priority: 'Medium',
  status: 'Not Started',
  start_date: todayIso(),
  due_date: todayIso(),
  estimated_minutes: 60,
  actual_minutes: 0,
  progress_pct: 0,
  energy_level: 'Medium',
  preferred_time: 'Morning',
  next_action: '',
  depends_on_id: '',
  depends_lag_days: 0,
  notes: '',
  ...overrides,
});

const isDoneStatus = (status: string) => ['Completed', 'Done', 'Submitted'].includes(status);

export const TaskManagerScreen: React.FC<{
  tasks: TaskRecord[];
  skills: SkillRecord[];
  options: DropdownOption[];
  initialFilter?: string;
  writeFrozen: boolean;
  onRefresh: () => void;
  onManageDropdown: (cat: string) => void;
  onError: (msg: string) => void;
}> = ({ tasks, skills, options, initialFilter, writeFrozen, onRefresh, onManageDropdown, onError }) => {
  const [view, setView] = useState<'list' | 'cards' | 'gantt'>('list');
  const [zoom, setZoom] = useState<'day' | 'week' | 'month'>('week');
  const [query, setQuery] = useState('');
  const [quickTab, setQuickTab] = useState<string>(
    initialFilter === 'overdue' ? 'overdue' : initialFilter === 'active' ? 'active' : 'active',
  );
  const [priorityFilter, setPriorityFilter] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<TaskFormState>(emptyForm());
  const [cascadePreview, setCascadePreview] = useState<{ rootId: string; moves: CascadeMoveItem[] } | null>(null);

  const today = todayIso();
  const coreTasks = tasks.filter((t) => t.task_kind === 'core' && !t.archived);

  const tabCounts = useMemo(() => {
    const nonArch = tasks.filter((t) => !t.archived);
    return {
      active: nonArch.filter((t) => !isDoneStatus(t.status)).length,
      core: nonArch.filter((t) => t.task_kind === 'core').length,
      child_daily: nonArch.filter((t) => t.task_kind === 'child_daily').length,
      independent_daily: nonArch.filter((t) => t.task_kind === 'independent_daily').length,
      blocked: nonArch.filter((t) => t.dependency_status === 'blocked' || t.status === 'Blocked').length,
      overdue: nonArch.filter((t) => !isDoneStatus(t.status) && t.due_date && t.due_date < today).length,
      completed: nonArch.filter((t) => isDoneStatus(t.status)).length,
      archived: tasks.filter((t) => t.archived).length,
    };
  }, [tasks, today]);

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (quickTab === 'archived') {
        if (!t.archived) return false;
      } else {
        if (t.archived) return false;
        if (quickTab === 'active' && isDoneStatus(t.status)) return false;
        if (quickTab === 'core' && t.task_kind !== 'core') return false;
        if (quickTab === 'child_daily' && t.task_kind !== 'child_daily') return false;
        if (quickTab === 'independent_daily' && t.task_kind !== 'independent_daily') return false;
        if (quickTab === 'blocked' && t.dependency_status !== 'blocked' && t.status !== 'Blocked') return false;
        if (quickTab === 'overdue' && (isDoneStatus(t.status) || !t.due_date || t.due_date >= today)) return false;
        if (quickTab === 'completed' && !isDoneStatus(t.status)) return false;
      }
      if (query && !t.task_name.toLowerCase().includes(query.toLowerCase()) && !t.notes.toLowerCase().includes(query.toLowerCase())) {
        return false;
      }
      if (priorityFilter && t.priority !== priorityFilter) return false;
      return true;
    });
  }, [tasks, query, quickTab, priorityFilter, today]);

  const openCreate = (overrides?: Partial<TaskFormState>) => {
    setForm(emptyForm(overrides));
    setEditorOpen(true);
  };

  const openEdit = (t: TaskRecord) => {
    setForm({
      id: t.id,
      task_name: t.task_name,
      task_kind: t.task_kind,
      parent_task_id: t.parent_task_id ?? '',
      skill_id: t.skill_id ?? '',
      area: t.area,
      task_type: t.task_type,
      priority: t.priority,
      status: t.status,
      start_date: t.start_date ?? '',
      due_date: t.due_date ?? '',
      estimated_minutes: t.estimated_minutes,
      actual_minutes: t.actual_minutes,
      progress_pct: t.progress_pct,
      energy_level: t.energy_level,
      preferred_time: t.preferred_time,
      next_action: t.next_action,
      depends_on_id: t.depends_on[0]?.task_id ?? '',
      depends_lag_days: t.depends_on[0]?.lag_days ?? 0,
      notes: t.notes,
    });
    setEditorOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        parent_task_id: form.parent_task_id || null,
        skill_id: form.skill_id || null,
        start_date: form.start_date || null,
        due_date: form.due_date || null,
        depends_on: form.depends_on_id
          ? [{ task_id: form.depends_on_id, lag_days: Number(form.depends_lag_days) || 0 }]
          : [],
      };
      if (form.id) {
        if (form.due_date) {
          const moves = await ipcInvoke<CascadeMoveItem[]>('tasks.preview_cascade', {
            task_id: form.id,
            new_due_date: form.due_date,
          });
          await ipcInvoke('tasks.update', payload);
          setEditorOpen(false);
          onRefresh();
          if (moves.length > 0) {
            setCascadePreview({ rootId: form.id, moves });
          }
          return;
        }
        await ipcInvoke('tasks.update', payload);
      } else {
        await ipcInvoke('tasks.create', payload);
      }
      setEditorOpen(false);
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not save task.');
    }
  };

  const handleApplyCascade = async () => {
    if (!cascadePreview) return;
    try {
      await ipcInvoke('tasks.apply_cascade', { moves: cascadePreview.moves });
      setCascadePreview(null);
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Cascade update failed.');
    }
  };

  const handleDuplicate = async (id: string) => {
    try {
      await ipcInvoke('tasks.duplicate', { id });
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Duplicate failed.');
    }
  };

  const handleArchive = async (id: string, archived: boolean) => {
    try {
      await ipcInvoke('tasks.archive', { id, archived });
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Archive update failed.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await ipcInvoke('tasks.delete', { id });
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Delete failed.');
    }
  };

  // Gantt window calculations
  const scheduled = filtered.filter((t) => t.start_date || t.due_date);
  const unscheduled = filtered.filter((t) => !t.start_date && !t.due_date);
  const daySpan = zoom === 'day' ? 14 : zoom === 'week' ? 28 : 60;
  const ganttStart = new Date(`${today}T00:00:00Z`);
  ganttStart.setUTCDate(ganttStart.getUTCDate() - 4);
  const dayMs = 86_400_000;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Task Manager</h1>
          <p className="page-subtitle">
            Single owner for Core, Child Daily, and Independent Daily tasks with automatic rollups & Gantt timeline.
          </p>
        </div>
        <button className="btn btn-primary" disabled={writeFrozen} onClick={() => openCreate()}>
          <Plus size={16} /> Add Task
        </button>
      </div>

      {/* Horizontal Header Sub-Tab / Filter Bar */}
      <HeaderFilterBar
        ariaLabel="Task category filters"
        activeId={quickTab}
        onSelect={setQuickTab}
        items={[
          { id: 'active', label: 'Active', count: tabCounts.active },
          { id: 'core', label: 'Core Tasks', count: tabCounts.core },
          { id: 'child_daily', label: 'Child Daily', count: tabCounts.child_daily },
          { id: 'independent_daily', label: 'Independent', count: tabCounts.independent_daily },
          { id: 'blocked', label: 'Blocked', count: tabCounts.blocked },
          { id: 'overdue', label: 'Overdue', count: tabCounts.overdue },
          { id: 'completed', label: 'Completed', count: tabCounts.completed },
          { id: 'archived', label: 'Archived', count: tabCounts.archived },
        ]}
        rightSlot={
          <div className="tabs" role="tablist" aria-label="Task view mode" style={{ padding: 2 }}>
            <button className={`tab ${view === 'list' ? 'active' : ''}`} style={{ padding: '4px 9px' }} onClick={() => setView('list')}>
              <List size={14} /> List
            </button>
            <button className={`tab ${view === 'cards' ? 'active' : ''}`} style={{ padding: '4px 9px' }} onClick={() => setView('cards')}>
              <LayoutGrid size={14} /> Cards
            </button>
            <button className={`tab ${view === 'gantt' ? 'active' : ''}`} style={{ padding: '4px 9px' }} onClick={() => setView('gantt')}>
              <GanttChart size={14} /> Gantt
            </button>
          </div>
        }
      />

      {/* Compact Search & Priority Bar */}
      <div className="card mb-4" style={{ padding: '10px 14px' }}>
        <div className="flex-row">
          <div style={{ position: 'relative', minWidth: 200, flex: 1 }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }} />
            <input
              className="input"
              style={{ paddingLeft: 32 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tasks by name or notes…"
            />
          </div>
          <select className="select" style={{ width: 'auto' }} value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
            <option value="">All priorities</option>
            {options
              .filter((o) => o.category === 'priority' && o.is_active)
              .sort((a, b) => a.sort_order - b.sort_order)
              .map((o) => (
                <option key={o.id} value={o.value}>{o.label}</option>
              ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          svg="empty-tasks.svg"
          imageFile="tasks-empty.jpg"
          title="No matching tasks yet"
          description="Create your first Core, Child Daily, or Independent Daily task to start tracking progress and dependencies."
          action={
            <button className="btn btn-primary" disabled={writeFrozen} onClick={() => openCreate()}>
              <Plus size={15} /> Create Task
            </button>
          }
        />
      ) : view === 'list' ? (
        <div className="card table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Kind</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Due Date</th>
                <th>Progress</th>
                <th>Time</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={t.id}>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: 0, fontWeight: 600, textAlign: 'left' }}
                      onClick={() => openEdit(t)}
                    >
                      {t.task_name}
                    </button>
                    <div className="small muted flex-row">
                      <span>{resolveOptionLabel(options, 'area', t.area)}</span>
                      {t.dependency_status === 'blocked' && (
                        <span className="badge badge-danger"><AlertTriangle size={11} /> Blocked by dependency</span>
                      )}
                      {t.has_children && <span className="badge badge-accent">{t.child_count} child rollup</span>}
                    </div>
                  </td>
                  <td><span className="badge">{t.task_kind.replace('_', ' ')}</span></td>
                  <td>
                    <span className={`badge ${t.priority === 'Critical' ? 'badge-danger' : t.priority === 'High' ? 'badge-warning' : 'badge-accent'}`}>
                      {resolveOptionLabel(options, 'priority', t.priority)}
                    </span>
                  </td>
                  <td><span className={`badge ${isDoneStatus(t.status) ? 'badge-success' : t.status === 'Blocked' ? 'badge-danger' : ''}`}>{resolveOptionLabel(options, 'status', t.status)}</span></td>
                  <td className="tabular small">{t.due_date ?? '—'}</td>
                  <td style={{ width: 120 }}><ProgressBar value={t.progress_pct} /></td>
                  <td className="tabular small muted">{formatMinutes(t.actual_minutes)} / {formatMinutes(t.estimated_minutes)}</td>
                  <td>
                    <div className="row-actions">
                      <button className="btn btn-ghost btn-sm" onClick={() => openEdit(t)} title="Edit" aria-label={`Edit ${t.task_name}`}>
                        <Pencil size={13} />
                      </button>
                      {t.task_kind === 'core' && !t.archived && (
                        <button
                          className="btn btn-ghost btn-sm"
                          disabled={writeFrozen}
                          onClick={() => openCreate({ task_kind: 'child_daily', parent_task_id: t.id, skill_id: t.skill_id ?? '', area: t.area, priority: t.priority })}
                          title="Add Child Daily Task"
                        >
                          <Plus size={13} />
                        </button>
                      )}
                      <button className="btn btn-ghost btn-sm" disabled={writeFrozen} onClick={() => handleDuplicate(t.id)} title="Duplicate">
                        <Copy size={13} />
                      </button>
                      <button
                        className="btn btn-ghost btn-sm"
                        disabled={writeFrozen}
                        onClick={() => handleArchive(t.id, !t.archived)}
                        title={t.archived ? 'Restore' : 'Archive'}
                      >
                        {t.archived ? <RotateCcw size={13} /> : <Archive size={13} />}
                      </button>
                      <button className="btn btn-ghost btn-sm" disabled={writeFrozen} onClick={() => handleDelete(t.id)} title="Delete">
                        <Trash2 size={13} color="var(--danger)" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : view === 'cards' ? (
        <div className="grid-3">
          {filtered.map((t) => (
            <div key={t.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="flex-between">
                <span className={`badge ${t.priority === 'Critical' ? 'badge-danger' : t.priority === 'High' ? 'badge-warning' : 'badge-accent'}`}>
                  {resolveOptionLabel(options, 'priority', t.priority)}
                </span>
                <span className="badge">{resolveOptionLabel(options, 'status', t.status)}</span>
              </div>
              <h3 style={{ margin: 0, cursor: 'pointer' }} onClick={() => openEdit(t)}>{t.task_name}</h3>
              <div className="small muted">{resolveOptionLabel(options, 'area', t.area)} · {t.due_date ?? 'Unscheduled'} · {formatMinutes(t.estimated_minutes)}</div>
              {t.dependency_status === 'blocked' && (
                <span className="badge badge-danger"><AlertTriangle size={12} /> Blocked prerequisite</span>
              )}
              <ProgressBar value={t.progress_pct} label={t.has_children ? `Rolled up (${t.child_count} child)` : 'Progress'} />
              <div className="flex-between mt-2">
                <button className="btn btn-sm" onClick={() => openEdit(t)}><Pencil size={12} /> Edit</button>
                <div className="row-actions">
                  <button className="btn btn-ghost btn-sm" disabled={writeFrozen} onClick={() => handleDuplicate(t.id)} title="Duplicate"><Copy size={13} /></button>
                  <button className="btn btn-ghost btn-sm" disabled={writeFrozen} onClick={() => handleArchive(t.id, !t.archived)} title={t.archived ? 'Restore' : 'Archive'}>
                    {t.archived ? <RotateCcw size={13} /> : <Archive size={13} />}
                  </button>
                  <button className="btn btn-ghost btn-sm" disabled={writeFrozen} onClick={() => handleDelete(t.id)} title="Delete">
                    <Trash2 size={13} color="var(--danger)" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card">
          <div className="flex-between mb-3">
            <h3 className="card-title">Interactive Gantt Timeline</h3>
            <div className="tabs">
              {(['day', 'week', 'month'] as const).map((z) => (
                <button key={z} className={`tab ${zoom === z ? 'active' : ''}`} onClick={() => setZoom(z)}>
                  {z.charAt(0).toUpperCase() + z.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div className="table-wrap" style={{ position: 'relative' }}>
            <div style={{ minWidth: 760 }}>
              <div style={{ position: 'relative', paddingLeft: 210, marginBottom: 8, fontSize: 11, color: 'var(--text-muted)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{ganttStart.toISOString().slice(5, 10)}</span>
                  <span style={{ color: 'var(--accent)', fontWeight: 700 }}>Today ({today.slice(5)})</span>
                  <span>{new Date(ganttStart.getTime() + daySpan * dayMs).toISOString().slice(5, 10)}</span>
                </div>
              </div>

              {scheduled.map((t) => {
                const s = new Date(`${t.start_date ?? t.due_date ?? today}T00:00:00Z`);
                const e = new Date(`${t.due_date ?? t.start_date ?? today}T00:00:00Z`);
                const startOffset = ((s.getTime() - ganttStart.getTime()) / dayMs / daySpan) * 100;
                const widthPct = Math.max(4, (((e.getTime() - s.getTime()) / dayMs + 1) / daySpan) * 100);
                const clampedLeft = Math.max(0, Math.min(96, startOffset));
                const isBlocked = t.dependency_status === 'blocked' || t.status === 'Blocked';
                return (
                  <div
                    key={t.id}
                    style={{ display: 'grid', gridTemplateColumns: '210px 1fr', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--border-subtle)' }}
                  >
                    <button
                      className="btn btn-ghost btn-sm"
                      style={{ justifyContent: 'flex-start', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      onClick={() => openEdit(t)}
                    >
                      {t.task_name}
                    </button>
                    <div style={{ position: 'relative', height: 26, background: 'var(--bg-surface-alt)', borderRadius: 6 }}>
                      <div style={{ position: 'absolute', left: `${(4 / daySpan) * 100}%`, top: 0, bottom: 0, width: 2, background: 'var(--accent)', opacity: 0.45 }} />
                      <button
                        type="button"
                        onClick={() => openEdit(t)}
                        title={`${t.task_name} (${t.start_date ?? '?'} → ${t.due_date ?? '?'}) ${isBlocked ? '— BLOCKED' : ''}`}
                        className={isBlocked ? 'gantt-bar-blocked' : undefined}
                        style={{
                          position: 'absolute',
                          left: `${clampedLeft}%`,
                          width: `${Math.min(100 - clampedLeft, widthPct)}%`,
                          top: 3,
                          height: 20,
                          border: 0,
                          borderRadius: 5,
                          background: isBlocked ? 'var(--danger)' : isDoneStatus(t.status) ? 'var(--success)' : 'var(--chart-1)',
                          color: '#fff',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: 'pointer',
                          overflow: 'hidden',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {t.progress_pct}%
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {unscheduled.length > 0 && (
            <div className="mt-4">
              <div className="small muted mb-2"><strong>Unscheduled Tray</strong> (click to assign dates)</div>
              <div className="flex-row">
                {unscheduled.map((u) => (
                  <button key={u.id} className="btn btn-sm" onClick={() => openEdit(u)}>{u.task_name}</button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Centered Task Add/Edit Popup Modal */}
      {editorOpen && (
        <ModalDialog
          title={form.id ? 'Edit Task' : 'Add New Task'}
          subtitle="Core tasks roll up progress & hours automatically from Child Daily tasks."
          size="lg"
          ariaLabel="Task Editor"
          onClose={() => setEditorOpen(false)}
          footer={
            <>
              {form.id && (
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ marginRight: 'auto' }}
                  disabled={writeFrozen}
                  onClick={async () => {
                    await handleDelete(form.id!);
                    setEditorOpen(false);
                  }}
                >
                  <Trash2 size={14} /> Delete Task
                </button>
              )}
              <button type="button" className="btn" onClick={() => setEditorOpen(false)}>Cancel</button>
              <button type="submit" form="task-editor-form" className="btn btn-primary" disabled={writeFrozen}>
                {form.id ? 'Save Changes' : 'Create Task'}
              </button>
            </>
          }
        >
          <form id="task-editor-form" onSubmit={handleSave}>
            <div className="field">
              <label className="field-label">Task Name</label>
              <input className="input" value={form.task_name} onChange={(e) => setForm({ ...form, task_name: e.target.value })} placeholder="e.g., Implement SQLCipher backup restore tests" required />
            </div>

            <div className="grid-2">
              <div className="field">
                <label className="field-label">
                  Task Hierarchy Kind
                  <StaticHint tip="Core tasks roll up progress from Child Daily tasks automatically." />
                </label>
                <select className="select" value={form.task_kind} onChange={(e) => setForm({ ...form, task_kind: e.target.value as TaskFormState['task_kind'] })}>
                  <option value="independent_daily">Independent Daily</option>
                  <option value="core">Core Task (Parent)</option>
                  <option value="child_daily">Child Daily Task</option>
                </select>
              </div>

              {form.task_kind === 'child_daily' && (
                <div className="field">
                  <label className="field-label">Parent Core Task</label>
                  <select className="select" value={form.parent_task_id} onChange={(e) => setForm({ ...form, parent_task_id: e.target.value })}>
                    <option value="">Select parent core task…</option>
                    {coreTasks.filter((c) => c.id !== form.id).map((c) => (
                      <option key={c.id} value={c.id}>{c.task_name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid-2">
              <SelectWithManage label="Area" category="area" value={form.area} options={options} onChange={(v) => setForm({ ...form, area: v })} onManage={onManageDropdown} />
              <SelectWithManage label="Task Type" category="task_type" value={form.task_type} options={options} onChange={(v) => setForm({ ...form, task_type: v })} onManage={onManageDropdown} />
            </div>

            <div className="grid-2">
              <SelectWithManage label="Priority" category="priority" value={form.priority} options={options} onChange={(v) => setForm({ ...form, priority: v })} onManage={onManageDropdown} />
              <SelectWithManage label="Status" category="status" value={form.status} options={options} onChange={(v) => setForm({ ...form, status: v })} onManage={onManageDropdown} />
            </div>

            <div className="grid-2">
              <div className="field">
                <label className="field-label">Start Date</label>
                <input type="date" className="input" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
              </div>
              <div className="field">
                <label className="field-label">Due Date</label>
                <input type="date" className="input" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
              </div>
            </div>

            <div className="grid-3">
              <div className="field">
                <label className="field-label">Est. min</label>
                <input type="number" className="input tabular" min={0} value={form.estimated_minutes} onChange={(e) => setForm({ ...form, estimated_minutes: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label className="field-label">Actual min</label>
                <input type="number" className="input tabular" min={0} value={form.actual_minutes} onChange={(e) => setForm({ ...form, actual_minutes: Number(e.target.value) })} />
              </div>
              <div className="field">
                <label className="field-label">Progress %</label>
                <input type="number" className="input tabular" min={0} max={100} value={form.progress_pct} onChange={(e) => setForm({ ...form, progress_pct: Number(e.target.value) })} />
              </div>
            </div>

            <div className="grid-2">
              <SelectWithManage label="Energy" category="energy_level" value={form.energy_level} options={options} onChange={(v) => setForm({ ...form, energy_level: v })} onManage={onManageDropdown} />
              <SelectWithManage label="Preferred Time" category="preferred_time" value={form.preferred_time} options={options} onChange={(v) => setForm({ ...form, preferred_time: v })} onManage={onManageDropdown} />
            </div>

            <div className="grid-2">
              <div className="field">
                <label className="field-label">Linked Skill</label>
                <select className="select" value={form.skill_id} onChange={(e) => setForm({ ...form, skill_id: e.target.value })}>
                  <option value="">None (or inherit from Core)</option>
                  {skills.filter((s) => !s.archived).map((s) => (
                    <option key={s.id} value={s.id}>{s.skill_name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label">Depends On (Finish-to-Start)</label>
                <select className="select" value={form.depends_on_id} onChange={(e) => setForm({ ...form, depends_on_id: e.target.value })}>
                  <option value="">No prerequisite</option>
                  {tasks.filter((t) => !t.archived && t.id !== form.id).map((t) => (
                    <option key={t.id} value={t.id}>{t.task_name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field">
              <label className="field-label">Next Action</label>
              <input className="input" value={form.next_action} onChange={(e) => setForm({ ...form, next_action: e.target.value })} placeholder="Concrete 5-minute next step…" />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Notes</label>
              <textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Context, checklist notes, or blockers…" />
            </div>
          </form>
        </ModalDialog>
      )}

      {/* Cascade Move Preview Modal */}
      {cascadePreview && (
        <ModalDialog
          title="Cascade Dependent Tasks?"
          subtitle={`Moving this task pushes ${cascadePreview.moves.length} downstream dependent task(s).`}
          size="md"
          ariaLabel="Dependency Cascade Preview"
          onClose={() => setCascadePreview(null)}
          footer={
            <>
              <button className="btn" onClick={() => setCascadePreview(null)}>Keep Current Dates</button>
              <button className="btn btn-primary" onClick={handleApplyCascade}>Apply Cascade Moves</button>
            </>
          }
        >
          <div className="table-wrap">
            <table className="data-table" style={{ minWidth: 380 }}>
              <thead><tr><th>Task</th><th>Old Due</th><th>New Due</th></tr></thead>
              <tbody>
                {cascadePreview.moves.map((m) => (
                  <tr key={m.task_id}>
                    <td>{m.task_name}</td>
                    <td className="tabular muted">{m.old_due_date ?? '—'}</td>
                    <td className="tabular" style={{ fontWeight: 600 }}>{m.new_due_date ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ModalDialog>
      )}
    </div>
  );
};
