import React, { useState } from 'react';
import { BookOpen, ExternalLink, Plus, Trash2, X } from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { DropdownOption, LearningRecord, SkillRecord, TaskRecord } from '../../src/types';
import { formatMinutes, todayIso } from '../../src/types';
import { EmptyState, SelectWithManage } from '../SharedUI/Primitives';

export const LearningHistoryScreen: React.FC<{
  records: LearningRecord[];
  skills: SkillRecord[];
  tasks: TaskRecord[];
  options: DropdownOption[];
  writeFrozen: boolean;
  onRefresh: () => void;
  onManageDropdown: (cat: string) => void;
  onError: (msg: string) => void;
}> = ({ records, skills, tasks, options, writeFrozen, onRefresh, onManageDropdown, onError }) => {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Partial<LearningRecord>>({});

  const skillName = (id: string) => skills.find((s) => s.id === id)?.skill_name ?? 'Skill';

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = { ...form, minutes_spent: Number(form.minutes_spent ?? 60) };
      if (form.id) {
        await ipcInvoke('learning.update', payload);
      } else {
        await ipcInvoke('learning.create', payload);
      }
      setOpen(false);
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not save session.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Learning History</h1>
          <p className="page-subtitle">Log sessions to automatically recalculate parent skill totals and rubric evidence.</p>
        </div>
        <button
          className="btn btn-primary"
          disabled={writeFrozen || skills.length === 0}
          onClick={() => {
            setForm({ skill_id: skills[0]?.id ?? '', activity_focus: '', activity_type: 'Hands-On', resource_type: 'Docs', learning_mode: 'Solo', start_date: todayIso(), end_date: todayIso(), minutes_spent: 60, what_worked_on: '', what_learned: '', practice_project: '', evidence_link: '', outcome: '', next_action: '', notes: '' });
            setOpen(true);
          }}
        >
          <Plus size={15} /> Log Session
        </button>
      </div>

      {records.length === 0 ? (
        <EmptyState svg="empty-skills.svg" imageFile="learning-empty.jpg" title="No learning sessions logged yet" description="Record your study or hands-on practice to build skill hours and rubric evidence." />
      ) : (
        <div className="card table-wrap">
          <table className="data-table">
            <thead><tr><th>Focus</th><th>Skill</th><th>Date</th><th>Duration</th><th>Type</th><th>Outcome</th><th>Actions</th></tr></thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id}>
                  <td>
                    <button className="btn btn-ghost btn-sm" style={{ padding: 0, fontWeight: 600 }} onClick={() => { setForm(r); setOpen(true); }}>
                      <BookOpen size={13} /> {r.activity_focus}
                    </button>
                  </td>
                  <td><span className="badge badge-accent">{skillName(r.skill_id)}</span></td>
                  <td className="tabular small">{r.end_date}</td>
                  <td className="tabular">{formatMinutes(r.minutes_spent)}</td>
                  <td className="small muted">{r.activity_type} · {r.learning_mode}</td>
                  <td className="small">{r.outcome || '—'}</td>
                  <td>
                    <div className="row-actions">
                      {r.evidence_link && <a href={r.evidence_link} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm"><ExternalLink size={13} /></a>}
                      <button className="btn btn-ghost btn-sm" disabled={writeFrozen} onClick={async () => { await ipcInvoke('learning.delete', { id: r.id }); onRefresh(); }}>
                        <Trash2 size={13} color="var(--danger)" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <div className="drawer-overlay" role="dialog" aria-label="Learning Session Editor">
          <form className="drawer" onSubmit={save}>
            <div className="flex-between mb-3">
              <h2 style={{ margin: 0 }}>{form.id ? 'Edit Learning Session' : 'Log Learning Session'}</h2>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}><X size={18} /></button>
            </div>
            <div className="field">
              <label className="field-label">Parent Skill</label>
              <select className="select" value={form.skill_id ?? ''} onChange={(e) => setForm({ ...form, skill_id: e.target.value })} required>
                {skills.filter((s) => !s.archived).map((s) => <option key={s.id} value={s.id}>{s.skill_name}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="field-label">Activity Focus</label>
              <input className="input" value={form.activity_focus ?? ''} onChange={(e) => setForm({ ...form, activity_focus: e.target.value })} placeholder="e.g., Implementing async pipes with Tokio" required />
            </div>
            <div className="grid-2">
              <SelectWithManage label="Activity Type" category="learning_activity_type" value={form.activity_type ?? ''} options={options} onChange={(v) => setForm({ ...form, activity_type: v })} onManage={onManageDropdown} />
              <SelectWithManage label="Resource Type" category="resource_type" value={form.resource_type ?? ''} options={options} onChange={(v) => setForm({ ...form, resource_type: v })} onManage={onManageDropdown} />
            </div>
            <div className="grid-3">
              <div className="field"><label className="field-label">Start Date</label><input type="date" className="input" value={form.start_date ?? todayIso()} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></div>
              <div className="field"><label className="field-label">End Date</label><input type="date" className="input" value={form.end_date ?? todayIso()} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></div>
              <div className="field"><label className="field-label">Minutes</label><input type="number" min={1} className="input tabular" value={form.minutes_spent ?? 60} onChange={(e) => setForm({ ...form, minutes_spent: Number(e.target.value) })} /></div>
            </div>
            <div className="field"><label className="field-label">Linked Task (Optional)</label><select className="select" value={form.task_id ?? ''} onChange={(e) => setForm({ ...form, task_id: e.target.value || null })}><option value="">None</option>{tasks.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.task_name}</option>)}</select></div>
            <div className="field"><label className="field-label">What Learned</label><textarea className="textarea" value={form.what_learned ?? ''} onChange={(e) => setForm({ ...form, what_learned: e.target.value })} placeholder="Key takeaways and breakthroughs…" /></div>
            <div className="field"><label className="field-label">Practice Project</label><input className="input" value={form.practice_project ?? ''} onChange={(e) => setForm({ ...form, practice_project: e.target.value })} placeholder="Mini-project or repo built…" /></div>
            <div className="field"><label className="field-label">Evidence Link (https://)</label><input className="input" value={form.evidence_link ?? ''} onChange={(e) => setForm({ ...form, evidence_link: e.target.value })} placeholder="https://..." /></div>
            <div className="field"><label className="field-label">Outcome</label><input className="input" value={form.outcome ?? ''} onChange={(e) => setForm({ ...form, outcome: e.target.value })} placeholder="What concrete result did this produce?" /></div>
            <div className="flex-between mt-3">
              <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={writeFrozen}>Save Session</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
