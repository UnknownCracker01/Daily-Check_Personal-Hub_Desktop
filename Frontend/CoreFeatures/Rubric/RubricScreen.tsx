import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Circle, Lightbulb } from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { RubricEvaluation, SkillRecord } from '../../src/types';
import { ProgressBar } from '../SharedUI/Primitives';

export const RubricScreen: React.FC<{
  skills: SkillRecord[];
  initialSkillId?: string;
  onError: (msg: string) => void;
}> = ({ skills, initialSkillId, onError }) => {
  const activeSkills = skills.filter((s) => !s.archived);
  const [skillId, setSkillId] = useState(initialSkillId ?? activeSkills[0]?.id ?? '');
  const [evaluation, setEvaluation] = useState<RubricEvaluation | null>(null);

  useEffect(() => {
    if (!skillId && activeSkills[0]) setSkillId(activeSkills[0].id);
  }, [activeSkills, skillId]);

  useEffect(() => {
    if (!skillId) return;
    ipcInvoke<{ evaluation: RubricEvaluation }>('rubric.get', { skill_id: skillId })
      .then((res) => setEvaluation(res.evaluation))
      .catch((err) => onError(err?.message ?? 'Could not evaluate rubric.'));
  }, [skillId, onError]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Offline Rubric & Evidence</h1>
          <p className="page-subtitle">Contiguous 5-level evaluation computed from your logged Learning History sessions.</p>
        </div>
        <select className="select" style={{ width: 'auto', minWidth: 220 }} value={skillId} onChange={(e) => setSkillId(e.target.value)}>
          <option value="">Choose a skill…</option>
          {activeSkills.map((s) => <option key={s.id} value={s.id}>{s.skill_name}</option>)}
        </select>
      </div>

      {!evaluation ? (
        <div className="card muted">Select a skill to evaluate its 5-level rubric progression.</div>
      ) : (
        <>
          <div className="card mb-4">
            <div className="flex-between">
              <div className="flex-row">
                <Award size={28} color="var(--accent)" />
                <div>
                  <div className="small muted">Contiguous Evidenced Level</div>
                  <h2 style={{ margin: 0 }}>Level {evaluation.achieved_level} — {evaluation.achieved_level_name}</h2>
                </div>
              </div>
              <div className="flex-row small tabular">
                <span className="badge">{evaluation.total_sessions} sessions</span>
                <span className="badge">{evaluation.total_minutes} min</span>
                <span className="badge">{evaluation.total_projects} projects</span>
                <span className="badge">{evaluation.total_evidence_links} links</span>
              </div>
            </div>
            {evaluation.next_missing_criterion && (
              <div className="banner banner-info mt-3">
                <span className="flex-row"><Lightbulb size={16} /> <strong>Next missing:</strong> {evaluation.next_missing_criterion}</span>
              </div>
            )}
            {evaluation.recommended_offline_exercise && (
              <p className="small muted mt-2"><strong>Suggested Offline Exercise:</strong> {evaluation.recommended_offline_exercise}</p>
            )}
          </div>

          <div className="grid-2">
            {evaluation.level_statuses.map((lvl) => (
              <div key={lvl.level} className="card" style={{ borderLeft: `4px solid ${lvl.counted_toward_contiguous ? 'var(--success)' : lvl.satisfied ? 'var(--warning)' : 'var(--border-strong)'}` }}>
                <div className="flex-between mb-2">
                  <h3 className="card-title">
                    {lvl.counted_toward_contiguous ? <CheckCircle2 size={17} color="var(--success)" /> : <Circle size={17} color="var(--text-muted)" />}
                    Level {lvl.level}: {lvl.name}
                  </h3>
                  <span className={`badge ${lvl.counted_toward_contiguous ? 'badge-success' : lvl.satisfied ? 'badge-warning' : ''}`}>
                    {lvl.counted_toward_contiguous ? 'Evidenced' : lvl.satisfied ? 'Held (lower incomplete)' : 'In progress'}
                  </span>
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
                <p className="small muted mt-3" style={{ marginBottom: 0 }}>Exercise: {lvl.offline_exercise}</p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
