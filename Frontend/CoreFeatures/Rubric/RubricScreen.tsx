import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CheckSquare,
  Circle,
  Lightbulb,
  Lock,
  Save,
  Square,
} from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { RubricEvaluation, SkillRecord } from '../../src/types';
import {
  EvidenceAttachmentField,
  HeaderFilterBar,
  ProgressBar,
} from '../SharedUI/Primitives';

interface LevelDraft {
  level: number;
  manual_completed: boolean;
  evidence_link: string;
  notes: string;
}

export const RubricScreen: React.FC<{
  skills: SkillRecord[];
  initialSkillId?: string;
  writeFrozen?: boolean;
  onRefresh?: () => void;
  onError: (msg: string) => void;
  onNotify?: (msg: string) => void;
}> = ({ skills, initialSkillId, writeFrozen = false, onRefresh, onError, onNotify }) => {
  const activeSkills = useMemo(() => skills.filter((s) => !s.archived), [skills]);
  const [skillId, setSkillId] = useState<string>(() => initialSkillId ?? activeSkills[0]?.id ?? '');
  const [evaluation, setEvaluation] = useState<RubricEvaluation | null>(null);
  const [drafts, setDrafts] = useState<Record<number, LevelDraft>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialSkillId && activeSkills.some((s) => s.id === initialSkillId)) {
      setSkillId(initialSkillId);
    }
  }, [initialSkillId, activeSkills]);

  useEffect(() => {
    if ((!skillId || !activeSkills.some((s) => s.id === skillId)) && activeSkills[0]) {
      setSkillId(activeSkills[0].id);
    }
  }, [activeSkills, skillId]);

  const loadRubric = async (sid: string) => {
    if (!sid) {
      setEvaluation(null);
      return;
    }
    try {
      const res = await ipcInvoke<{ evaluation: RubricEvaluation }>('rubric.get', { skill_id: sid });
      setEvaluation(res.evaluation);
      const nextDrafts: Record<number, LevelDraft> = {};
      for (const lvl of res.evaluation?.level_statuses ?? []) {
        nextDrafts[lvl.level] = {
          level: lvl.level,
          manual_completed: Boolean(lvl.manual_completed),
          evidence_link: lvl.evidence_link ?? '',
          notes: lvl.notes ?? '',
        };
      }
      setDrafts(nextDrafts);
      setDirty(false);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not evaluate rubric.');
    }
  };

  useEffect(() => {
    loadRubric(skillId);
  }, [skillId]);

  const updateDraft = (level: number, patch: Partial<LevelDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [level]: {
        level,
        manual_completed: prev[level]?.manual_completed ?? false,
        evidence_link: prev[level]?.evidence_link ?? '',
        notes: prev[level]?.notes ?? '',
        ...patch,
      },
    }));
    setDirty(true);
  };

  const applyManualBarLevel = (targetLevel: number) => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (let lvl = 1; lvl <= 5; lvl++) {
        next[lvl] = {
          level: lvl,
          manual_completed: lvl <= targetLevel,
          evidence_link: prev[lvl]?.evidence_link ?? '',
          notes: prev[lvl]?.notes ?? '',
        };
      }
      return next;
    });
    setDirty(true);
  };

  const saveProgress = async (syncSkill = true) => {
    if (!skillId) return;
    setSaving(true);
    try {
      const overrides = Object.values(drafts).sort((a, b) => a.level - b.level);
      const res = await ipcInvoke<{ evaluation: RubricEvaluation }>('rubric.update_progress', {
        skill_id: skillId,
        overrides,
        sync_skill_level: syncSkill,
      });
      setEvaluation(res.evaluation);
      setDirty(false);
      onNotify?.('Rubric progress saved (rubric rules remain protected and read-only).');
      onRefresh?.();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not save rubric progress.');
    } finally {
      setSaving(false);
    }
  };

  const selectedSkill = activeSkills.find((s) => s.id === skillId);
  const manualCheckedCount = Object.values(drafts).filter((d) => d.manual_completed).length;
  const effectiveAchieved = evaluation
    ? (() => {
        let lvl = 0;
        for (const ls of evaluation.level_statuses) {
          const sat = Boolean(ls.auto_satisfied ?? ls.satisfied) || Boolean(drafts[ls.level]?.manual_completed);
          if (sat) lvl = ls.level;
          else break;
        }
        return lvl;
      })()
    : 0;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Offline Rubric & Evidence</h1>
          <p className="page-subtitle">
            Check off prior knowledge levels manually and attach URLs or local files. Underlying rubric rules remain protected and read-only.
          </p>
        </div>
        <div className="row-actions">
          <select
            className="select"
            aria-label="Select skill"
            style={{ width: 'auto', minWidth: 220 }}
            value={skillId}
            onChange={(e) => setSkillId(e.target.value)}
          >
            <option value="">Choose a skill…</option>
            {activeSkills.map((s) => (
              <option key={s.id} value={s.id}>
                {s.skill_name} (L{s.current_level}→L{s.target_level})
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary"
            disabled={writeFrozen || !skillId || !dirty || saving}
            onClick={() => saveProgress(true)}
          >
            <Save size={15} /> {saving ? 'Saving…' : 'Save Progress'}
          </button>
        </div>
      </div>

      {activeSkills.length > 0 && (
        <HeaderFilterBar
          ariaLabel="Skills rubric selector"
          activeId={skillId}
          onSelect={setSkillId}
          items={activeSkills.map((s) => ({
            id: s.id,
            label: s.skill_name,
            count: s.current_level,
          }))}
          rightSlot={
            <span className="badge badge-accent" title="Rubric threshold rules cannot be altered">
              <Lock size={11} /> Criteria Read-Only
            </span>
          }
        />
      )}

      {!evaluation ? (
        <div className="card muted">
          {activeSkills.length === 0
            ? 'Add a skill in the Skills view first to evaluate its 5-level rubric.'
            : 'Select a skill to view and update its 5-level rubric progress.'}
        </div>
      ) : (
        <>
          <div className="card mb-4">
            <div className="flex-between mb-3">
              <div className="flex-row">
                <Award size={28} color="var(--accent)" />
                <div>
                  <div className="small muted">
                    {selectedSkill?.skill_name ?? 'Skill'} · Contiguous Evidenced Level
                  </div>
                  <h2 style={{ margin: 0 }}>
                    Level {effectiveAchieved} / 5 — {evaluation.level_statuses.find((l) => l.level === effectiveAchieved)?.name ?? 'Unrated'}
                  </h2>
                </div>
              </div>
              <div className="flex-row small tabular">
                <span className="badge">{evaluation.total_sessions} sessions</span>
                <span className="badge">{evaluation.total_minutes} min</span>
                <span className="badge">{evaluation.total_projects} projects</span>
                <span className="badge">{evaluation.total_evidence_links} links/files</span>
                {manualCheckedCount > 0 && (
                  <span className="badge badge-accent">{manualCheckedCount} manual</span>
                )}
              </div>
            </div>

            {/* Interactive Manual Progress Bar */}
            <div className="mb-3">
              <ProgressBar
                value={effectiveAchieved * 20}
                label="Manual / Evidenced Mastery Bar (click a level step below to check off prior knowledge)"
                color="var(--success)"
              />
              <div className="flex-row mt-2" role="group" aria-label="Set rubric progress level">
                {[0, 1, 2, 3, 4, 5].map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    disabled={writeFrozen}
                    className={`btn btn-sm ${effectiveAchieved >= lvl && lvl > 0 ? 'btn-primary' : ''}`}
                    onClick={() => applyManualBarLevel(lvl)}
                  >
                    {lvl === 0 ? 'Clear Manual' : `L${lvl}`}
                  </button>
                ))}
                {dirty && <span className="badge badge-warning">Unsaved changes</span>}
              </div>
            </div>

            {evaluation.next_missing_criterion && (
              <div className="banner banner-info mt-3" style={{ marginBottom: 6 }}>
                <span className="flex-row">
                  <Lightbulb size={16} /> <strong>Next auto-criterion:</strong> {evaluation.next_missing_criterion}
                </span>
              </div>
            )}
            {evaluation.recommended_offline_exercise && (
              <p className="small muted mt-2" style={{ marginBottom: 0 }}>
                <strong>Suggested Offline Exercise:</strong> {evaluation.recommended_offline_exercise}
              </p>
            )}
          </div>

          <div className="grid-2">
            {evaluation.level_statuses.map((lvl) => {
              const draft = drafts[lvl.level] ?? {
                level: lvl.level,
                manual_completed: Boolean(lvl.manual_completed),
                evidence_link: lvl.evidence_link ?? '',
                notes: lvl.notes ?? '',
              };
              const isManual = draft.manual_completed;
              const isAuto = Boolean(lvl.auto_satisfied);
              const isSatisfied = isAuto || isManual;
              return (
                <div
                  key={lvl.level}
                  className="card"
                  style={{
                    borderLeft: `4px solid ${
                      isSatisfied ? 'var(--success)' : 'var(--border-strong)'
                    }`,
                  }}
                >
                  <div className="flex-between mb-2">
                    <h3 className="card-title">
                      {isSatisfied ? (
                        <CheckCircle2 size={17} color="var(--success)" />
                      ) : (
                        <Circle size={17} color="var(--text-muted)" />
                      )}
                      Level {lvl.level}: {lvl.name}
                    </h3>
                    <div className="row-actions">
                      {isAuto && <span className="badge badge-success">Auto-Evidenced</span>}
                      {isManual && <span className="badge badge-accent">Manually Checked</span>}
                      {!isAuto && !isManual && <span className="badge">In Progress</span>}
                    </div>
                  </div>

                  {/* Manual Check-Off (Protected criteria stay read-only below) */}
                  <div
                    className="card mb-3"
                    style={{ padding: 10, background: 'var(--bg-surface-alt)', boxShadow: 'none' }}
                  >
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: 0, fontWeight: 600 }}
                      disabled={writeFrozen}
                      onClick={() =>
                        updateDraft(lvl.level, { manual_completed: !draft.manual_completed })
                      }
                    >
                      {draft.manual_completed ? (
                        <CheckSquare size={16} color="var(--success)" />
                      ) : (
                        <Square size={16} />
                      )}
                      Mark Level {lvl.level} complete (prior knowledge / external proof)
                    </button>

                    <div className="mt-2">
                      <EvidenceAttachmentField
                        label={`Level ${lvl.level} Evidence (optional URL or local file)`}
                        value={draft.evidence_link}
                        disabled={writeFrozen}
                        onChange={(val) => updateDraft(lvl.level, { evidence_link: val })}
                        onError={onError}
                      />
                    </div>
                    <input
                      className="input small"
                      disabled={writeFrozen}
                      value={draft.notes}
                      onChange={(e) => updateDraft(lvl.level, { notes: e.target.value })}
                      placeholder="Optional note (e.g., Completed CS101 course prior to tracking)…"
                    />
                  </div>

                  {/* Read-Only Protected Criteria */}
                  <div className="small muted mb-2 flex-row">
                    <Lock size={11} /> Protected auto-evaluation criteria (read-only)
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {lvl.checks.map((c) => (
                      <div key={c.label}>
                        <ProgressBar
                          value={c.required === 0 ? 100 : (c.current / c.required) * 100}
                          label={`${c.label} (${c.current}/${c.required})`}
                          color={c.passed ? 'var(--success)' : 'var(--accent)'}
                        />
                      </div>
                    ))}
                  </div>
                  <p className="small muted mt-3" style={{ marginBottom: 0 }}>
                    Exercise: {lvl.offline_exercise}
                  </p>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
