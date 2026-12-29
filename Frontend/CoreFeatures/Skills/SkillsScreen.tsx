import React, { useMemo, useState } from 'react';
import {
  Archive,
  Award,
  ExternalLink,
  Eye,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { DropdownOption, SkillRecord } from '../../src/types';
import { formatMinutes, resolveOptionLabel } from '../../src/types';
import {
  EmptyState,
  EvidenceAttachmentField,
  EvidencePreviewModal,
  HeaderFilterBar,
  ModalDialog,
  openEvidenceTarget,
  ProgressBar,
  SelectWithManage,
} from '../SharedUI/Primitives';

export const SkillsScreen: React.FC<{
  skills: SkillRecord[];
  options: DropdownOption[];
  writeFrozen: boolean;
  onRefresh: () => void;
  onManageDropdown: (cat: string) => void;
  onOpenRubric: (skillId: string) => void;
  onError: (msg: string) => void;
}> = ({ skills, options, writeFrozen, onRefresh, onManageDropdown, onOpenRubric, onError }) => {
  const [catFilter, setCatFilter] = useState('ALL');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<SkillRecord> | null>(null);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);

  const categories = useMemo(
    () => Array.from(new Set(skills.filter((s) => !s.archived).map((s) => s.category))).sort(),
    [skills],
  );

  const visible = useMemo(() => {
    if (catFilter === 'ARCHIVED') return skills.filter((s) => s.archived);
    if (catFilter === 'ALL') return skills.filter((s) => !s.archived);
    return skills.filter((s) => !s.archived && s.category === catFilter);
  }, [skills, catFilter]);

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

  const deleteSkill = async (id: string) => {
    try {
      await ipcInvoke('skills.delete', { id });
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not delete skill.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Skills</h1>
          <p className="page-subtitle">Inventory of active skills with auto-rolled practice hours and URL or local evidence files.</p>
        </div>
        <button
          className="btn btn-primary"
          disabled={writeFrozen}
          onClick={() => {
            setEditing({
              skill_name: '',
              category: 'Programming',
              current_level: 1,
              target_level: 4,
              priority: 'Medium',
              overall_status: 'Active',
              confidence: 3,
              progress_pct: 10,
              evidence_link: '',
              next_goal: '',
              notes: '',
            });
            setOpen(true);
          }}
        >
          <Plus size={15} /> Add Skill
        </button>
      </div>

      <HeaderFilterBar
        ariaLabel="Skill category filters"
        activeId={catFilter}
        onSelect={setCatFilter}
        items={[
          { id: 'ALL', label: 'All Active', count: skills.filter((s) => !s.archived).length },
          ...categories.map((c) => ({
            id: c,
            label: c,
            count: skills.filter((s) => !s.archived && s.category === c).length,
          })),
          { id: 'ARCHIVED', label: 'Archived', count: skills.filter((s) => s.archived).length },
        ]}
      />

      {visible.length === 0 ? (
        <EmptyState
          svg="empty-skills.svg"
          imageFile="skills-empty.jpg"
          title="Build your skill inventory"
          description="Add the skills you are developing to connect learning sessions, tasks, rubrics, and roadmap steps."
        />
      ) : (
        <div className="grid-3">
          {visible.map((s) => {
            const isLocal = s.evidence_link?.startsWith('storage://');
            return (
              <div key={s.id} className="card" style={{ opacity: s.archived ? 0.65 : 1 }}>
                <div className="flex-between mb-2">
                  <span className="badge badge-accent">{resolveOptionLabel(options, 'skill_category', s.category)}</span>
                  <span className="badge tabular">L{s.current_level} → L{s.target_level}</span>
                </div>
                <h3 style={{ margin: '0 0 4px' }}>{s.skill_name}</h3>
                <div className="small muted tabular mb-3">
                  {formatMinutes(s.total_minutes)} logged · {resolveOptionLabel(options, 'priority', s.priority)} · Last: {s.last_practiced ?? 'Never'}
                </div>
                <ProgressBar value={s.progress_pct} label={`Confidence ${s.confidence}/5 · ${resolveOptionLabel(options, 'skill_status', s.overall_status)}`} />
                {s.next_goal && <p className="small muted mt-2">Next: {s.next_goal}</p>}
                <div className="flex-between mt-3">
                  <div className="row-actions">
                    <button className="btn btn-sm" onClick={() => { setEditing(s); setOpen(true); }}>
                      <Pencil size={12} /> Edit
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => onOpenRubric(s.id)}>
                      <Award size={13} /> Rubric
                    </button>
                  </div>
                  <div className="row-actions">
                    {s.evidence_link && (
                      isLocal ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Preview local evidence file"
                          onClick={() => setPreviewFileId(s.evidence_link.slice('storage://'.length))}
                        >
                          <Paperclip size={13} color="var(--accent)" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Open evidence URL"
                          onClick={() => openEvidenceTarget(s.evidence_link, onError)}
                        >
                          <ExternalLink size={13} />
                        </button>
                      )
                    )}
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={writeFrozen}
                      title={s.archived ? 'Restore skill' : 'Archive skill'}
                      onClick={async () => {
                        await ipcInvoke(s.archived ? 'skills.restore' : 'skills.archive', { id: s.id });
                        onRefresh();
                      }}
                    >
                      {s.archived ? <RotateCcw size={13} /> : <Archive size={13} />}
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={writeFrozen}
                      title="Delete skill"
                      onClick={() => deleteSkill(s.id)}
                    >
                      <Trash2 size={13} color="var(--danger)" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {open && editing && (
        <ModalDialog
          title={editing.id ? 'Edit Skill' : 'Add Skill'}
          subtitle="Link web URLs or attach private local PDFs, certificates, images, or notes."
          size="md"
          ariaLabel="Skill Editor"
          onClose={() => setOpen(false)}
          footer={
            <>
              {editing.id && (
                <button
                  type="button"
                  className="btn btn-danger"
                  style={{ marginRight: 'auto' }}
                  disabled={writeFrozen}
                  onClick={async () => {
                    await deleteSkill(editing.id!);
                    setOpen(false);
                  }}
                >
                  <Trash2 size={14} /> Delete
                </button>
              )}
              <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
              <button type="submit" form="skill-editor-form" className="btn btn-primary" disabled={writeFrozen}>
                Save Skill
              </button>
            </>
          }
        >
          <form id="skill-editor-form" onSubmit={saveSkill}>
            <div className="field">
              <label className="field-label">Skill Name</label>
              <input className="input" value={editing.skill_name ?? ''} onChange={(e) => setEditing({ ...editing, skill_name: e.target.value })} placeholder="e.g., Rust Systems Programming" required />
            </div>
            <div className="grid-3">
              <SelectWithManage label="Category" category="skill_category" value={editing.category ?? ''} options={options} onChange={(v) => setEditing({ ...editing, category: v })} onManage={onManageDropdown} />
              <SelectWithManage label="Status" category="skill_status" value={editing.overall_status ?? 'Active'} options={options} onChange={(v) => setEditing({ ...editing, overall_status: v })} onManage={onManageDropdown} />
              <SelectWithManage label="Priority" category="priority" value={editing.priority ?? 'Medium'} options={options} onChange={(v) => setEditing({ ...editing, priority: v })} onManage={onManageDropdown} />
            </div>
            <div className="grid-4" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
              <div className="field"><label className="field-label">Current Lvl</label><input type="number" min={1} max={5} className="input" value={editing.current_level ?? 1} onChange={(e) => setEditing({ ...editing, current_level: Number(e.target.value) })} /></div>
              <div className="field"><label className="field-label">Target Lvl</label><input type="number" min={1} max={5} className="input" value={editing.target_level ?? 4} onChange={(e) => setEditing({ ...editing, target_level: Number(e.target.value) })} /></div>
              <div className="field"><label className="field-label">Confidence</label><input type="number" min={1} max={5} className="input" value={editing.confidence ?? 3} onChange={(e) => setEditing({ ...editing, confidence: Number(e.target.value) })} /></div>
              <div className="field"><label className="field-label">Progress %</label><input type="number" min={0} max={100} className="input" value={editing.progress_pct ?? 0} onChange={(e) => setEditing({ ...editing, progress_pct: Number(e.target.value) })} /></div>
            </div>
            <EvidenceAttachmentField
              value={editing.evidence_link ?? ''}
              onChange={(val) => setEditing({ ...editing, evidence_link: val })}
              disabled={writeFrozen}
              onError={onError}
            />
            <div className="field">
              <label className="field-label">Next Goal</label>
              <input className="input" value={editing.next_goal ?? ''} onChange={(e) => setEditing({ ...editing, next_goal: e.target.value })} placeholder="Concrete next milestone…" />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Notes</label>
              <textarea className="textarea" value={editing.notes ?? ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} placeholder="Resources, references, or practice notes…" />
            </div>
          </form>
        </ModalDialog>
      )}

      {previewFileId && (
        <EvidencePreviewModal
          fileId={previewFileId}
          onClose={() => setPreviewFileId(null)}
          onError={onError}
        />
      )}
    </div>
  );
};

// Re-export Eye icon usage guard cleanly
export { Eye };
