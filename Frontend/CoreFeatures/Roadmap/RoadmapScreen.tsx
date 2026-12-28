import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  GitBranch,
  GitFork,
  Play,
  Plus,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ipcInvoke } from '../../src/ipc/client';
import type { RoadmapView, SkillRecord } from '../../src/types';
import { formatMinutes } from '../../src/types';
import { EmptyState, ProgressBar } from '../SharedUI/Primitives';

export const RoadmapScreen: React.FC<{
  roadmaps: RoadmapView[];
  skills: SkillRecord[];
  writeFrozen: boolean;
  onRefresh: () => void;
  onError: (msg: string) => void;
  onNotify: (msg: string) => void;
}> = ({ roadmaps, skills, writeFrozen, onRefresh, onError, onNotify }) => {
  const [selectedId, setSelectedId] = useState(roadmaps[0]?.id ?? '');
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<'markdown' | 'json'>('markdown');
  const [importContent, setImportContent] = useState(
    '# Systems Mastery Roadmap\n- [ ] Memory & Ownership\n- [ ] Async I/O <- Memory & Ownership\n- [ ] Security Hardening <- Async I/O\n- [ ] Benchmarking (optional) <- Security Hardening',
  );
  const [forkOpen, setForkOpen] = useState(false);
  const [forkMode, setForkMode] = useState<'keep_skill_mappings' | 'blank_skill_mappings'>('keep_skill_mappings');
  const [newSideQuest, setNewSideQuest] = useState('');

  const active = roadmaps.find((r) => r.id === selectedId) ?? roadmaps[0] ?? null;

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await ipcInvoke<{ id: string; title: string }>('roadmaps.import', {
        format: importFormat,
        content: importContent,
      });
      setSelectedId(res.id);
      setImportOpen(false);
      onNotify(`Imported roadmap "${res.title}".`);
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Roadmap import failed.');
    }
  };

  const handleFork = async () => {
    if (!active) return;
    try {
      const res = await ipcInvoke<{ id: string }>('roadmaps.fork', { id: active.id, mode: forkMode });
      setForkOpen(false);
      setSelectedId(res.id);
      onNotify('Roadmap forked.');
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Fork failed.');
    }
  };

  const toggleNode = async (nodeId: string, completed: boolean) => {
    if (!active) return;
    try {
      await ipcInvoke('roadmaps.update_node_mapping', {
        roadmap_id: active.id,
        node_id: nodeId,
        completed: !completed,
      });
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Update failed.');
    }
  };

  const mapNodeSkill = async (nodeId: string, skillId: string) => {
    if (!active) return;
    try {
      await ipcInvoke('roadmaps.update_node_mapping', {
        roadmap_id: active.id,
        node_id: nodeId,
        skill_id: skillId || null,
      });
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not map skill.');
    }
  };

  const addSideQuest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !newSideQuest.trim()) return;
    try {
      await ipcInvoke('roadmaps.add_side_quest', {
        roadmap_id: active.id,
        title: newSideQuest.trim(),
      });
      setNewSideQuest('');
      onRefresh();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not add side quest.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">DAG Roadmaps</h1>
          <p className="page-subtitle">Visual dependency graphs, safe Markdown/JSON import, forks, side quests & unblocked queues.</p>
        </div>
        <div className="row-actions">
          <select className="select" style={{ width: 'auto', minWidth: 200 }} value={active?.id ?? ''} onChange={(e) => setSelectedId(e.target.value)}>
            {roadmaps.map((r) => (
              <option key={r.id} value={r.id}>{r.title} ({r.status})</option>
            ))}
          </select>
          <button className="btn" disabled={writeFrozen || !active} onClick={() => setForkOpen(true)}>
            <GitFork size={14} /> Fork
          </button>
          <button className="btn btn-primary" disabled={writeFrozen} onClick={() => setImportOpen(true)}>
            <Upload size={14} /> Import MD / JSON
          </button>
        </div>
      </div>

      {!active ? (
        <EmptyState
          svg="empty-roadmap.svg"
          imageFile="roadmap-hero.jpg"
          title="No roadmaps yet"
          description="Import a safe Markdown checklist or JSON DAG to visualize your learning path and next unblocked milestones."
          action={<button className="btn btn-primary" disabled={writeFrozen} onClick={() => setImportOpen(true)}><Upload size={14} /> Import First Roadmap</button>}
        />
      ) : (
        <>
          <div className="card mb-4">
            <div className="flex-between mb-3">
              <div>
                <h2 className="card-title"><GitBranch size={18} color="var(--accent)" /> {active.title}</h2>
                <div className="small muted">{active.description || 'Layered directed acyclic graph'}</div>
              </div>
              <div className="row-actions">
                <span className={`badge ${active.status === 'active' ? 'badge-success' : 'badge-accent'}`}>{active.status}</span>
                {active.status !== 'active' && (
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={writeFrozen}
                    onClick={async () => {
                      await ipcInvoke('roadmaps.activate', { id: active.id });
                      onNotify('Roadmap activated.');
                      onRefresh();
                    }}
                  >
                    <Play size={13} /> Activate
                  </button>
                )}
              </div>
            </div>
            <ProgressBar
              value={active.analysis.progress_pct}
              label={`Required milestones completed (${active.analysis.required_completed} / ${active.analysis.required_total})`}
            />
            {active.analysis.incomplete_ancestor_warnings.length > 0 && (
              <div className="banner banner-warning mt-3" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                {active.analysis.incomplete_ancestor_warnings.map((w, i) => (
                  <span key={i} className="flex-row small"><AlertTriangle size={14} /> {w}</span>
                ))}
              </div>
            )}
          </div>

          <div className="grid-main-aside">
            {/* Layered Visual DAG Canvas */}
            <div className="card">
              <h3 className="card-title mb-3">Layered Dependency Graph</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {active.analysis.layered_nodes.map((layerIds, layerIdx) => (
                  <div key={layerIdx}>
                    <div className="small muted mb-2" style={{ fontWeight: 700 }}>
                      LAYER {layerIdx + 1}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
                      {layerIds.map((nid) => {
                        const node = active.nodes.find((n) => n.id === nid);
                        if (!node) return null;
                        const incoming = active.edges.filter((e) => e.to === nid).length;
                        return (
                          <div
                            key={nid}
                            className="card"
                            style={{
                              padding: 12,
                              background: node.completed ? 'var(--success-soft)' : 'var(--bg-surface-alt)',
                              border: `1.5px solid ${node.completed ? 'var(--success)' : 'var(--border-strong)'}`,
                            }}
                          >
                            <div className="flex-between mb-2">
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ padding: 0, fontWeight: 700 }}
                                disabled={writeFrozen}
                                onClick={() => toggleNode(node.id, node.completed)}
                              >
                                {node.completed ? <CheckCircle2 size={16} color="var(--success)" /> : <Circle size={16} />}
                                {node.title}
                              </button>
                            </div>
                            <div className="small muted mb-2 tabular">
                              {node.required ? 'Required' : 'Optional'} · {formatMinutes(node.estimated_minutes)} · {incoming} prereq(s)
                            </div>
                            <select
                              className="select"
                              style={{ padding: '4px 8px', fontSize: 12 }}
                              value={node.skill_id ?? ''}
                              disabled={writeFrozen}
                              onChange={(e) => mapNodeSkill(node.id, e.target.value)}
                            >
                              <option value="">Map to skill…</option>
                              {skills.filter((s) => !s.archived).map((s) => (
                                <option key={s.id} value={s.id}>{s.skill_name}</option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                    {layerIdx < active.analysis.layered_nodes.length - 1 && (
                      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8 }}>
                        <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden="true">
                          <path d="M12 0v16M6 10l6 7 6-7" stroke="var(--accent)" strokeWidth="2" fill="none" strokeLinecap="round" />
                        </svg>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="card">
                <h3 className="card-title mb-2"><Sparkles size={16} color="var(--accent)" /> Next Unblocked</h3>
                {active.analysis.next_unblocked.length === 0 ? (
                  <p className="small muted">All roadmap nodes are complete!</p>
                ) : (
                  active.analysis.next_unblocked.map((n) => (
                    <div key={n.id} className="flex-between small" style={{ padding: '6px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                      <strong>{n.title}</strong>
                      <span className="badge tabular">{formatMinutes(n.estimated_minutes)}</span>
                    </div>
                  ))
                )}
              </div>

              <div className="card">
                <h3 className="card-title mb-2">Off-Roadmap Side Quests</h3>
                <form onSubmit={addSideQuest} className="flex-row mb-3">
                  <input className="input" style={{ flex: 1 }} value={newSideQuest} onChange={(e) => setNewSideQuest(e.target.value)} placeholder="Add side quest…" />
                  <button className="btn btn-sm btn-primary" disabled={writeFrozen} type="submit"><Plus size={13} /></button>
                </form>
                {active.side_quests.length === 0 ? (
                  <p className="small muted">Explore optional curiosities without cluttering the main DAG.</p>
                ) : (
                  active.side_quests.map((sq) => (
                    <button
                      key={sq.id}
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ width: '100%', justifyContent: 'flex-start', textDecoration: sq.completed ? 'line-through' : 'none' }}
                      disabled={writeFrozen}
                      onClick={async () => {
                        await ipcInvoke('roadmaps.toggle_side_quest', { roadmap_id: active.id, side_quest_id: sq.id });
                        onRefresh();
                      }}
                    >
                      {sq.completed ? <CheckCircle2 size={14} color="var(--success)" /> : <Circle size={14} />}
                      {sq.title}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {importOpen && (
        <div className="overlay" role="dialog" aria-label="Import Roadmap">
          <form className="modal" onSubmit={handleImport}>
            <h2 style={{ marginTop: 0 }}>Import Safe Roadmap</h2>
            <div className="tabs mb-3">
              <button type="button" className={`tab ${importFormat === 'markdown' ? 'active' : ''}`} onClick={() => setImportFormat('markdown')}>Markdown</button>
              <button type="button" className={`tab ${importFormat === 'json' ? 'active' : ''}`} onClick={() => setImportFormat('json')}>JSON DAG</button>
            </div>
            <textarea className="textarea mono" style={{ minHeight: 180 }} value={importContent} onChange={(e) => setImportContent(e.target.value)} />
            <p className="hint-text">Active HTML/script tags and circular dependencies are automatically rejected.</p>
            <div className="flex-between mt-3">
              <button type="button" className="btn" onClick={() => setImportOpen(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary">Validate & Import</button>
            </div>
          </form>
        </div>
      )}

      {forkOpen && active && (
        <div className="overlay" role="dialog" aria-label="Fork Roadmap">
          <div className="modal">
            <h2 style={{ marginTop: 0 }}>Fork “{active.title}”</h2>
            <label className="flex-row mb-2" style={{ cursor: 'pointer' }}>
              <input type="radio" checked={forkMode === 'keep_skill_mappings'} onChange={() => setForkMode('keep_skill_mappings')} />
              <span>Keep existing skill mappings</span>
            </label>
            <label className="flex-row mb-3" style={{ cursor: 'pointer' }}>
              <input type="radio" checked={forkMode === 'blank_skill_mappings'} onChange={() => setForkMode('blank_skill_mappings')} />
              <span>Start with blank skill mappings</span>
            </label>
            <div className="flex-between">
              <button className="btn" onClick={() => setForkOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleFork}>Create Fork</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
