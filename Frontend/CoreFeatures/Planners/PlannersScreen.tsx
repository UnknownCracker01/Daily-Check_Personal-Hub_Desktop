import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarRange,
  Check,
  CheckSquare,
  Pencil,
  Pin,
  Plus,
  Save,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { CalendarEvent, DropdownOption, SkillRecord, TaskRecord } from '../../src/types';
import { formatMinutes, resolveOptionLabel, todayIso } from '../../src/types';
import { HeaderFilterBar, ModalDialog, SelectWithManage } from '../SharedUI/Primitives';

interface CheckItem {
  id: string;
  text: string;
  done: boolean;
}

interface EventDraft {
  id?: string;
  title: string;
  event_date: string;
  start_time: string;
  end_time: string;
  category: string;
  notes: string;
}

export const PlannersScreen: React.FC<{
  options: DropdownOption[];
  weekStartPref: string;
  writeFrozen: boolean;
  onManageDropdown: (cat: string) => void;
  onError: (msg: string) => void;
  onNotify: (msg: string) => void;
}> = ({ options, weekStartPref, writeFrozen, onManageDropdown, onError, onNotify }) => {
  const [tab, setTab] = useState<'weekly' | 'monthly'>('weekly');
  const [weekStartDate, setWeekStartDate] = useState(() => {
    const d = new Date(`${todayIso()}T00:00:00Z`);
    const day = d.getUTCDay();
    const target = weekStartPref === 'sunday' ? 0 : weekStartPref === 'saturday' ? 6 : 1;
    const diff = (day - target + 7) % 7;
    d.setUTCDate(d.getUTCDate() - diff);
    return d.toISOString().slice(0, 10);
  });
  const [monthKey, setMonthKey] = useState(todayIso().slice(0, 7));

  const [weeklyFocus, setWeeklyFocus] = useState('');
  const [weeklyNotes, setWeeklyNotes] = useState('');
  const [weeklyPriorities, setWeeklyPriorities] = useState<CheckItem[]>([]);
  const [newPriorityText, setNewPriorityText] = useState('');
  const [editingPriorityId, setEditingPriorityId] = useState<string | null>(null);
  const [editingPriorityText, setEditingPriorityText] = useState('');
  const [capacityMins, setCapacityMins] = useState(2400);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pinSelectId, setPinSelectId] = useState('');

  const [monthlyFocus, setMonthlyFocus] = useState('');
  const [monthlyNotes, setMonthlyNotes] = useState('');
  const [monthlyGoals, setMonthlyGoals] = useState<CheckItem[]>([]);
  const [newGoalText, setNewGoalText] = useState('');
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [editingGoalText, setEditingGoalText] = useState('');
  const [focusSkillIds, setFocusSkillIds] = useState<string[]>([]);

  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [skills, setSkills] = useState<SkillRecord[]>([]);

  const [eventModal, setEventModal] = useState<EventDraft | null>(null);

  const loadWeekly = async () => {
    try {
      const res = await ipcInvoke<{
        plan: {
          main_focus: string;
          notes: string;
          capacity_minutes: number;
          priorities: CheckItem[];
          pinned_task_ids: string[];
        };
        tasks: TaskRecord[];
        events: CalendarEvent[];
      }>('planners.weekly.get', { week_start_date: weekStartDate });
      setWeeklyFocus(res.plan.main_focus ?? '');
      setWeeklyNotes(res.plan.notes ?? '');
      setWeeklyPriorities(Array.isArray(res.plan.priorities) ? res.plan.priorities : []);
      setCapacityMins(res.plan.capacity_minutes ?? 2400);
      setPinnedIds(Array.isArray(res.plan.pinned_task_ids) ? res.plan.pinned_task_ids : []);
      setTasks(res.tasks);
      setEvents(res.events);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not load weekly planner.');
    }
  };

  const loadMonthly = async () => {
    try {
      const res = await ipcInvoke<{
        plan: {
          main_focus: string;
          notes: string;
          goals: CheckItem[];
          focus_skill_ids: string[];
        };
        tasks: TaskRecord[];
        events: CalendarEvent[];
        skills: SkillRecord[];
      }>('planners.monthly.get', { month_key: monthKey });
      setMonthlyFocus(res.plan.main_focus ?? '');
      setMonthlyNotes(res.plan.notes ?? '');
      setMonthlyGoals(Array.isArray(res.plan.goals) ? res.plan.goals : []);
      setFocusSkillIds(Array.isArray(res.plan.focus_skill_ids) ? res.plan.focus_skill_ids : []);
      setTasks(res.tasks);
      setEvents(res.events);
      setSkills(res.skills);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not load monthly planner.');
    }
  };

  useEffect(() => {
    if (tab === 'weekly') loadWeekly();
    else loadMonthly();
  }, [tab, weekStartDate, monthKey]);

  const reloadCurrent = () => (tab === 'weekly' ? loadWeekly() : loadMonthly());

  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${weekStartDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
  const weekEndDate = weekDays[6];
  const weeklyLoadMins = tasks
    .filter((t) => !t.archived && t.due_date && t.due_date >= weekStartDate && t.due_date <= weekEndDate)
    .reduce((sum, t) => sum + t.estimated_minutes, 0);

  const saveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventModal?.title.trim()) return;
    try {
      if (eventModal.id) {
        await ipcInvoke('events.update', { ...eventModal, title: eventModal.title.trim() });
        onNotify('Event updated.');
      } else {
        await ipcInvoke('events.create', { ...eventModal, title: eventModal.title.trim() });
        onNotify('Event added.');
      }
      setEventModal(null);
      reloadCurrent();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not save event.');
    }
  };

  const deleteEvent = async (id: string) => {
    try {
      await ipcInvoke('events.delete', { id });
      onNotify('Event deleted.');
      setEventModal(null);
      reloadCurrent();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not delete event.');
    }
  };

  const toggleSkillFocus = (id: string) => {
    setFocusSkillIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const pinnedTasks = tasks.filter((t) => pinnedIds.includes(t.id));
  const [yr, mo] = monthKey.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const monthDays = Array.from({ length: daysInMonth }, (_, i) => `${monthKey}-${String(i + 1).padStart(2, '0')}`);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Planners</h1>
          <p className="page-subtitle">Weekly capacity & pinned priorities honoring your week start, plus full monthly calendar grid.</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={writeFrozen}
          onClick={() =>
            setEventModal({
              title: '',
              event_date: todayIso(),
              start_time: '10:00',
              end_time: '11:00',
              category: 'General',
              notes: '',
            })
          }
        >
          <Plus size={15} /> Add Event
        </button>
      </div>

      <HeaderFilterBar
        ariaLabel="Planner view mode"
        activeId={tab}
        onSelect={(id) => setTab(id as 'weekly' | 'monthly')}
        items={[
          { id: 'weekly', label: 'Weekly Planner', icon: <CalendarRange size={14} /> },
          { id: 'monthly', label: 'Monthly Planner', icon: <Calendar size={14} />, count: events.filter((e) => e.event_date.startsWith(monthKey)).length },
        ]}
      />

      {tab === 'weekly' ? (
        <>
          <div className="card mb-4">
            <div className="flex-between mb-3">
              <div className="flex-row">
                <label className="small muted">Week starting</label>
                <input type="date" className="input" style={{ width: 'auto' }} value={weekStartDate} onChange={(e) => setWeekStartDate(e.target.value)} />
                <span className="badge tabular">{formatMinutes(weeklyLoadMins)} / {formatMinutes(capacityMins)}</span>
              </div>
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={writeFrozen}
                  onClick={async () => {
                    await ipcInvoke('planners.weekly.delete', { week_start_date: weekStartDate });
                    onNotify('Weekly plan cleared.');
                    loadWeekly();
                  }}
                >
                  <Trash2 size={13} /> Clear
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={writeFrozen}
                  onClick={async () => {
                    try {
                      await ipcInvoke('planners.weekly.upsert', {
                        week_start_date: weekStartDate,
                        main_focus: weeklyFocus,
                        priorities: weeklyPriorities,
                        pinned_task_ids: pinnedIds,
                        capacity_minutes: capacityMins,
                        notes: weeklyNotes,
                      });
                      onNotify('Weekly plan saved.');
                    } catch (err: unknown) {
                      onError((err as { message?: string })?.message ?? 'Could not save weekly plan.');
                    }
                  }}
                >
                  <Save size={13} /> Save Week
                </button>
              </div>
            </div>

            {weeklyLoadMins > capacityMins && (
              <div className="banner banner-warning">
                <span className="flex-row"><AlertTriangle size={16} /> Capacity overload: estimated due tasks exceed weekly capacity by {formatMinutes(weeklyLoadMins - capacityMins)}.</span>
              </div>
            )}

            <div className="grid-2">
              <div className="field">
                <label className="field-label">Main Weekly Focus</label>
                <input className="input" value={weeklyFocus} onChange={(e) => setWeeklyFocus(e.target.value)} placeholder="One outcome that makes this week a win…" />
              </div>
              <div className="field">
                <label className="field-label">Capacity (minutes)</label>
                <input type="number" className="input tabular" value={capacityMins} onChange={(e) => setCapacityMins(Number(e.target.value))} />
              </div>
            </div>

            <div className="grid-2 mt-2">
              <div>
                <label className="field-label">Weekly Priorities Checklist</label>
                <div className="flex-row mb-2">
                  <input className="input" style={{ flex: 1 }} value={newPriorityText} onChange={(e) => setNewPriorityText(e.target.value)} placeholder="Add a key priority for this week…" />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!newPriorityText.trim()}
                    onClick={() => {
                      setWeeklyPriorities((prev) => [...prev, { id: `${Date.now()}`, text: newPriorityText.trim(), done: false }]);
                      setNewPriorityText('');
                    }}
                  >
                    <Plus size={13} /> Add
                  </button>
                </div>
                {weeklyPriorities.map((item) => (
                  <div key={item.id} className="flex-between small" style={{ padding: '4px 0' }}>
                    {editingPriorityId === item.id ? (
                      <div className="flex-row" style={{ flex: 1 }}>
                        <input className="input small" value={editingPriorityText} onChange={(e) => setEditingPriorityText(e.target.value)} autoFocus />
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => {
                          setWeeklyPriorities((prev) => prev.map((x) => (x.id === item.id ? { ...x, text: editingPriorityText.trim() || x.text } : x)));
                          setEditingPriorityId(null);
                        }}><Check size={12} /></button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingPriorityId(null)}><X size={12} /></button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: 0, textDecoration: item.done ? 'line-through' : 'none' }}
                          onClick={() => setWeeklyPriorities((prev) => prev.map((x) => (x.id === item.id ? { ...x, done: !x.done } : x)))}
                        >
                          {item.done ? <CheckSquare size={14} color="var(--success)" /> : <Square size={14} />}
                          {item.text}
                        </button>
                        <div className="row-actions">
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditingPriorityId(item.id); setEditingPriorityText(item.text); }}><Pencil size={12} /></button>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWeeklyPriorities((prev) => prev.filter((x) => x.id !== item.id))}><Trash2 size={12} color="var(--danger)" /></button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>

              <div>
                <label className="field-label">Pinned Tasks</label>
                <div className="flex-row mb-2">
                  <select className="select" style={{ flex: 1 }} value={pinSelectId} onChange={(e) => setPinSelectId(e.target.value)}>
                    <option value="">Select task to pin…</option>
                    {tasks.filter((t) => !t.archived && !pinnedIds.includes(t.id)).map((t) => (
                      <option key={t.id} value={t.id}>{t.task_name} ({t.due_date ?? 'No date'})</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!pinSelectId}
                    onClick={() => {
                      setPinnedIds((prev) => [...prev, pinSelectId]);
                      setPinSelectId('');
                    }}
                  >
                    <Pin size={13} /> Pin
                  </button>
                </div>
                {pinnedTasks.map((pt) => {
                  const outside = Boolean(pt.due_date && (pt.due_date < weekStartDate || pt.due_date > weekEndDate));
                  return (
                    <div key={pt.id} className="flex-between small" style={{ padding: '4px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                      <span className="flex-row">
                        <Pin size={12} color="var(--accent)" />
                        <span>{pt.task_name}</span>
                        {outside && <span className="badge badge-warning">Outside week ({pt.due_date})</span>}
                      </span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPinnedIds((prev) => prev.filter((x) => x !== pt.id))}>Unpin</button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="field mt-3" style={{ marginBottom: 0 }}>
              <label className="field-label">Weekly Notes</label>
              <textarea className="textarea" value={weeklyNotes} onChange={(e) => setWeeklyNotes(e.target.value)} placeholder="Blockers, energy expectations, or reminders…" />
            </div>
          </div>

          <div className="grid-4">
            {weekDays.map((day) => {
              const dayTasks = tasks.filter((t) => t.due_date === day);
              const dayEvents = events.filter((e) => e.event_date === day);
              return (
                <div key={day} className="card" style={{ padding: 12 }}>
                  <div className="flex-between mb-2">
                    <strong className="tabular small">{day}</strong>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: 2 }}
                      title={`Add event on ${day}`}
                      onClick={() => setEventModal({ title: '', event_date: day, start_time: '09:00', end_time: '10:00', category: 'General', notes: '' })}
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                  {dayEvents.map((ev) => (
                    <div key={ev.id} className="small">
                      <button
                        type="button"
                        className="small badge badge-accent"
                        style={{ display: 'flex', justifyContent: 'space-between', width: '100%', marginBottom: 4, border: 0, cursor: 'pointer', whiteSpace: 'normal', textAlign: 'left' }}
                        title={resolveOptionLabel(options, 'event_category', ev.category)}
                        onClick={() => setEventModal(ev)}
                      >
                        <span>{ev.title}</span>
                        <Pencil size={11} />
                      </button>
                    </div>
                  ))}
                  {dayTasks.map((t) => (
                    <div key={t.id} className="small" style={{ padding: '4px 0', borderBottom: '1px solid var(--border-subtle)' }}>{t.task_name}</div>
                  ))}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <div className="card mb-4">
            <div className="flex-between mb-3">
              <input type="month" className="input" style={{ width: 'auto' }} value={monthKey} onChange={(e) => setMonthKey(e.target.value)} />
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={writeFrozen}
                  onClick={async () => {
                    await ipcInvoke('planners.monthly.delete', { month_key: monthKey });
                    onNotify('Monthly plan cleared.');
                    loadMonthly();
                  }}
                >
                  <Trash2 size={13} /> Clear
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={writeFrozen}
                  onClick={async () => {
                    try {
                      await ipcInvoke('planners.monthly.upsert', {
                        month_key: monthKey,
                        main_focus: monthlyFocus,
                        goals: monthlyGoals,
                        focus_skill_ids: focusSkillIds,
                        notes: monthlyNotes,
                      });
                      onNotify('Monthly plan saved.');
                    } catch (err: unknown) {
                      onError((err as { message?: string })?.message ?? 'Could not save monthly plan.');
                    }
                  }}
                >
                  <Save size={13} /> Save Month
                </button>
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label className="field-label">Monthly Theme / Focus</label>
                <input className="input" value={monthlyFocus} onChange={(e) => setMonthlyFocus(e.target.value)} placeholder="Your overarching goal for this month…" />
              </div>
              <div className="field">
                <label className="field-label">Focus Skills ({focusSkillIds.length} selected)</label>
                <div className="flex-row">
                  {skills.map((s) => {
                    const active = focusSkillIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={`badge ${active ? 'badge-accent' : ''}`}
                        style={{ border: '1px solid var(--border-subtle)', cursor: 'pointer' }}
                        onClick={() => toggleSkillFocus(s.id)}
                      >
                        {s.skill_name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid-2 mt-2">
              <div>
                <label className="field-label">Monthly Goals Checklist</label>
                <div className="flex-row mb-2">
                  <input className="input" style={{ flex: 1 }} value={newGoalText} onChange={(e) => setNewGoalText(e.target.value)} placeholder="Add a monthly milestone…" />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!newGoalText.trim()}
                    onClick={() => {
                      setMonthlyGoals((prev) => [...prev, { id: `${Date.now()}`, text: newGoalText.trim(), done: false }]);
                      setNewGoalText('');
                    }}
                  >
                    <Plus size={13} /> Add
                  </button>
                </div>
                {monthlyGoals.map((g) => (
                  <div key={g.id} className="flex-between small" style={{ padding: '4px 0' }}>
                    {editingGoalId === g.id ? (
                      <div className="flex-row" style={{ flex: 1 }}>
                        <input className="input small" value={editingGoalText} onChange={(e) => setEditingGoalText(e.target.value)} autoFocus />
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => {
                          setMonthlyGoals((prev) => prev.map((x) => (x.id === g.id ? { ...x, text: editingGoalText.trim() || x.text } : x)));
                          setEditingGoalId(null);
                        }}><Check size={12} /></button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingGoalId(null)}><X size={12} /></button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: 0, textDecoration: g.done ? 'line-through' : 'none' }}
                          onClick={() => setMonthlyGoals((prev) => prev.map((x) => (x.id === g.id ? { ...x, done: !x.done } : x)))}
                        >
                          {g.done ? <CheckSquare size={14} color="var(--success)" /> : <Square size={14} />}
                          {g.text}
                        </button>
                        <div className="row-actions">
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditingGoalId(g.id); setEditingGoalText(g.text); }}><Pencil size={12} /></button>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMonthlyGoals((prev) => prev.filter((x) => x.id !== g.id))}><Trash2 size={12} color="var(--danger)" /></button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label className="field-label">Monthly Reflection & Notes</label>
                <textarea className="textarea" value={monthlyNotes} onChange={(e) => setMonthlyNotes(e.target.value)} placeholder="Big rocks, travel dates, exams, or themes for the month…" />
              </div>
            </div>
          </div>

          <div className="card">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 8 }}>
              {monthDays.map((day) => {
                const dayTasks = tasks.filter((t) => t.due_date === day);
                const dayEvents = events.filter((e) => e.event_date === day);
                return (
                  <div
                    key={day}
                    style={{
                      minHeight: 78,
                      padding: 8,
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid var(--border-subtle)',
                      background: day === todayIso() ? 'var(--accent-soft)' : 'var(--bg-surface-alt)',
                    }}
                  >
                    <div className="flex-between">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm tabular"
                        style={{ padding: 0, fontWeight: 700 }}
                        onClick={() => { setWeekStartDate(day); setTab('weekly'); }}
                      >
                        {Number(day.slice(8))}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: 2 }}
                        onClick={() => setEventModal({ title: '', event_date: day, start_time: '10:00', end_time: '11:00', category: 'General', notes: '' })}
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                    {dayTasks.length > 0 && <div className="small badge mt-2">{dayTasks.length} task(s)</div>}
                    {dayEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        className="small badge badge-accent mt-2"
                        style={{ border: 0, cursor: 'pointer', display: 'block', width: '100%', textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}
                        onClick={() => setEventModal(ev)}
                      >
                        {ev.title}
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* Centered Add / Edit Calendar Event Modal */}
      {eventModal && (
        <ModalDialog
          title={eventModal.id ? 'Edit Calendar Event' : 'Add Calendar Event'}
          size="md"
          onClose={() => setEventModal(null)}
          footer={
            <>
              {eventModal.id && (
                <button type="button" className="btn btn-danger" style={{ marginRight: 'auto' }} disabled={writeFrozen} onClick={() => deleteEvent(eventModal.id!)}>
                  <Trash2 size={14} /> Delete
                </button>
              )}
              <button type="button" className="btn" onClick={() => setEventModal(null)}>Cancel</button>
              <button type="submit" form="event-editor-form" className="btn btn-primary" disabled={writeFrozen}>
                {eventModal.id ? 'Save Event' : 'Create Event'}
              </button>
            </>
          }
        >
          <form id="event-editor-form" onSubmit={saveEvent}>
            <div className="field">
              <label className="field-label">Title</label>
              <input className="input" value={eventModal.title} onChange={(e) => setEventModal({ ...eventModal, title: e.target.value })} placeholder="e.g., Internship Technical Screen" required />
            </div>
            <div className="grid-3">
              <div className="field"><label className="field-label">Date</label><input type="date" className="input" value={eventModal.event_date} onChange={(e) => setEventModal({ ...eventModal, event_date: e.target.value })} required /></div>
              <div className="field"><label className="field-label">Start Time</label><input type="time" className="input" value={eventModal.start_time} onChange={(e) => setEventModal({ ...eventModal, start_time: e.target.value })} /></div>
              <div className="field"><label className="field-label">End Time</label><input type="time" className="input" value={eventModal.end_time} onChange={(e) => setEventModal({ ...eventModal, end_time: e.target.value })} /></div>
            </div>
            <SelectWithManage label="Event Category" category="event_category" value={eventModal.category} options={options} onChange={(v) => setEventModal({ ...eventModal, category: v })} onManage={onManageDropdown} />
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Notes</label>
              <textarea className="textarea" value={eventModal.notes} onChange={(e) => setEventModal({ ...eventModal, notes: e.target.value })} placeholder="Agenda, location, or prep notes…" />
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
};
