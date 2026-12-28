import React, { useState } from 'react';
import { Archive, Award, ExternalLink, Plus, RotateCcw, X } from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { DropdownOption, SkillRecord } from '../../src/types';
import { formatMinutes } from '../../src/types';
import { EmptyState, ProgressBar, SelectWithManage } from '../SharedUI/Primitives';

export const SkillsScreen: React.FC<{
  skills: SkillRecord[];
  options: DropdownOption[];
  writeFrozen: boolean;
  onRefresh: () => void;
  onManageDropdown: (cat: string) => void;
  onOpenRubric: (skillId: string) => void;
  onError: (msg: string) => void;
}> = ({ skills, options, writeFrozen, onRefresh, onManageDropdown, onOpenRubric, onError }) => {
  const [showArchived, setShowArchived] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<SkillRecord> | null>(null);

  const visible = skills.filter((s) => (showArchived ? true : !s.archived));

  const saveSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing?.skill_name?.trim()) return;
    try {
      const payload = {
        ...editing,
        sub_skills: editing.sub_skills ?? [],
        current_level: Number(editing.current_level ?? 1),
        target_level: Number(editing.target_level ?? 4),
        progress_pct: Number(editing.progress_pct ?? 0),
        confidence: Number(editing.confidence ?? 3),
      };
      if (editing.id) {
        await ipcInvoke('skills.update', payload);
      } else {
        await ipcInvoke('skills.create', payload);
      }
      setOpen(false);
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not save skill.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Skills</h1>
          <p className="page-subtitle">Inventory of active skills with auto-rolled practice hours and validated evidence links.</p>
        </div>
        <div className="row-actions">
          <label className="flex-row small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
          <button
            className="btn btn-primary"
            disabled={writeFrozen}
            onClick={() => {
              setEditing({ skill_name: '', category: 'Technical', current_level: 1, target_level: 4, priority: 'Medium', overall_status: 'Active', confidence: 3, progress_pct: 10, evidence_link: '', next_goal: '', notes: '' });
              setOpen(true);
            }}
          >
            <Plus size={15} /> Add Skill
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          svg="empty-skills.svg"
          imageFile="skills-empty.jpg"
          title="Build your skill inventory"
          description="Add the skills you are developing to connect learning sessions, tasks, rubrics, and roadmap steps."
        />
      ) : (
        <div className="grid-3">
          {visible.map((s) => (
            <div key={s.id} className="card" style={{ opacity: s.archived ? 0.65 : 1 }}>
              <div className="flex-between mb-2">
                <span className="badge badge-accent">{s.category}</span>
                <span className="badge tabular">L{s.current_level} → L{s.target_level}</span>
              </div>
              <h3 style={{ margin: '0 0 4px' }}>{s.skill_name}</h3>
              <div className="small muted tabular mb-3">
                {formatMinutes(s.total_minutes)} logged · Last: {s.last_practiced ?? 'Never'}
              </div>
              <ProgressBar value={s.progress_pct} label={`Confidence ${s.confidence}/5`} />
              {s.next_goal && <p className="small muted mt-2">Next: {s.next_goal}</p>}
              <div className="flex-between mt-3">
                <div className="row-actions">
                  <button className="btn btn-sm" onClick={() => { setEditing(s); setOpen(true); }}>Edit</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => onOpenRubric(s.id)}><Award size={13} /> Rubric</button>
                </div>
                <div className="row-actions">
                  {s.evidence_link && (
                    <a href={s.evidence_link} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" title="Evidence link">
                      <ExternalLink size={13} />
                    </a>
                  )}
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={writeFrozen}
                    onClick={async () => {
                      await ipcInvoke(s.archived ? 'skills.restore' : 'skills.archive', { id: s.id });
                      onRefresh();
                    }}
                  >
                    {s.archived ? <RotateCcw size={13} /> : <Archive size={13} />}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {open && editing && (
        <div className="drawer-overlay" role="dialog" aria-label="Skill Editor">
          <form className="drawer" onSubmit={saveSkill}>
            <div className="flex-between mb-3">
              <h2 style={{ margin: 0 }}>{editing.id ? 'Edit Skill' : 'Add Skill'}</h2>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}><X size={18} /></button>
            </div>
            <div className="field">
              <label className="field-label">Skill Name</label>
              <input className="input" value={editing.skill_name ?? ''} onChange={(e) => setEditing({ ...editing, skill_name: e.target.value })} placeholder="e.g., Rust Systems Programming" required />
            </div>
            <SelectWithManage label="Category" category="skill_category" value={editing.category ?? ''} options={options} onChange={(v) => setEditing({ ...editing, category: v })} onManage={onManageDropdown} />
            <div className="grid-3">
              <div className="field"><label className="field-label">Current Lvl</label><input type="number" min={1} max={5} className="input" value={editing.current_level ?? 1} onChange={(e) => setEditing({ ...editing, current_level: Number(e.target.value) })} /></div>
              <div className="field"><label className="field-label">Target Lvl</label><input type="number" min={1} max={5} className="input" value={editing.target_level ?? 4} onChange={(e) => setEditing({ ...editing, target_level: Number(e.target.value) })} /></div>
              <div className="field"><label className="field-label">Confidence</label><input type="number" min={1} max={5} className="input" value={editing.confidence ?? 3} onChange={(e) => setEditing({ ...editing, confidence: Number(e.target.value) })} /></div>
            </div>
            <div className="field">
              <label className="field-label">Evidence Link (http:// or https:// only)</label>
              <input className="input" value={editing.evidence_link ?? ''} onChange={(e) => setEditing({ ...editing, evidence_link: e.target.value })} placeholder="https://github.com/..." />
            </div>
            <div className="field">
              <label className="field-label">Next Goal</label>
              <input className="input" value={editing.next_goal ?? ''} onChange={(e) => setEditing({ ...editing, next_goal: e.target.value })} placeholder="Concrete next milestone…" />
            </div>
            <div className="field">
              <label className="field-label">Notes</label>
              <textarea className="textarea" value={editing.notes ?? ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} placeholder="Resources, references, or practice notes…" />
            </div>
            <div className="flex-between mt-3">
              <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={writeFrozen}>Save Skill</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
