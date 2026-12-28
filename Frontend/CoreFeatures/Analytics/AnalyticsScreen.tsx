import React, { useEffect, useState } from 'react';
import { BarChart3, Lock, Pencil, Snowflake, Trash2 } from 'lucide-react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { ipcInvoke } from '../../src/ipc/client';
import type { AnalyticsDashboard, RouteId } from '../../src/types';
import { formatMinutes, todayIso } from '../../src/types';
import { HeaderFilterBar, ModalDialog } from '../SharedUI/Primitives';

interface FrozenReview {
  id: string;
  period_type: string;
  period_key: string;
  metrics: {
    tasks_completed: number;
    tasks_overdue: number;
    learning_minutes: number;
    diary_entries: number;
    completion_rate_bps: number;
  };
  reflection: { wins?: string; improvements?: string };
  frozen_at: string;
}

const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];

export const AnalyticsScreen: React.FC<{
  writeFrozen: boolean;
  onNavigate: (route: RouteId, filterHint?: string) => void;
  onError: (msg: string) => void;
  onNotify: (msg: string) => void;
}> = ({ writeFrozen, onNavigate, onError, onNotify }) => {
  const [tab, setTab] = useState<'dashboards' | 'reviews'>('dashboards');
  const [dash, setDash] = useState<AnalyticsDashboard | null>(null);
  const [reviews, setReviews] = useState<FrozenReview[]>([]);
  const [periodType, setPeriodType] = useState<'monthly' | 'yearly'>('monthly');
  const [periodKey, setPeriodKey] = useState(todayIso().slice(0, 7));
  const [wins, setWins] = useState('');
  const [improvements, setImprovements] = useState('');
  const [editingReview, setEditingReview] = useState<FrozenReview | null>(null);

  const load = async () => {
    try {
      const [d, r] = await Promise.all([
        ipcInvoke<AnalyticsDashboard>('analytics.dashboard'),
        ipcInvoke<FrozenReview[]>('analytics.reviews.list'),
      ]);
      setDash(d);
      setReviews(r);
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not load analytics.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const freezeReview = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await ipcInvoke('analytics.reviews.freeze', {
        period_type: periodType,
        period_key: periodType === 'yearly' ? periodKey.slice(0, 4) : periodKey.slice(0, 7),
        reflection: { wins, improvements },
      });
      setWins('');
      setImprovements('');
      onNotify('Frozen review snapshot saved.');
      load();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not freeze review.');
    }
  };

  const saveEditedReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReview) return;
    try {
      await ipcInvoke('analytics.reviews.freeze', {
        period_type: editingReview.period_type,
        period_key: editingReview.period_key,
        reflection: editingReview.reflection,
      });
      setEditingReview(null);
      onNotify('Review reflection updated.');
      load();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not update review.');
    }
  };

  const deleteReview = async (id: string) => {
    try {
      await ipcInvoke('analytics.reviews.delete', { id });
      onNotify('Frozen review deleted.');
      load();
    } catch (err: unknown) {
      onError((err as { message?: string })?.message ?? 'Could not delete review.');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Analytics & Reviews</h1>
          <p className="page-subtitle">Exact-integer metrics, interactive drill-downs & frozen Monthly/Yearly reflection snapshots.</p>
        </div>
      </div>

      <HeaderFilterBar
        ariaLabel="Analytics sections"
        activeId={tab}
        onSelect={(id) => setTab(id as 'dashboards' | 'reviews')}
        items={[
          { id: 'dashboards', label: 'Dashboards', icon: <BarChart3 size={14} /> },
          { id: 'reviews', label: 'Frozen Reviews', icon: <Snowflake size={14} />, count: reviews.length },
        ]}
      />

      {tab === 'dashboards' && dash && (
        <>
          <div className="grid-4 mb-4">
            <div className="card">
              <div className="small muted">Completion Rate</div>
              <div className="kpi-value tabular">{(dash.completion_rate_bps / 100).toFixed(1)}%</div>
            </div>
            <div className="card">
              <div className="small muted">Total Learning</div>
              <div className="kpi-value tabular">{formatMinutes(dash.total_learning_minutes)}</div>
            </div>
            <div className="card">
              <div className="small muted">Diary Consistency</div>
              <div className="kpi-value tabular">{dash.diary_entries_count} <span className="small muted">({dash.diary_streak_days}d streak)</span></div>
            </div>
            <button className="card kpi-card" onClick={() => onNavigate('tasks', 'overdue')}>
              <span className="small muted">Overdue Tasks</span>
              <span className="kpi-value tabular" style={{ color: dash.overdue_tasks > 0 ? 'var(--danger)' : undefined }}>
                {dash.overdue_tasks}
              </span>
              <span className="small muted">Click to drill down →</span>
            </button>
          </div>

          <div className="grid-2 mb-4">
            <div className="card">
              <h3 className="card-title mb-2">Tasks by Priority</h3>
              <div style={{ width: '100%', height: 240 }}>
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={dash.tasks_by_priority} dataKey="value" nameKey="label" innerRadius={55} outerRadius={86} paddingAngle={3}>
                      {dash.tasks_by_priority.map((_, i) => (
                        <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <h3 className="card-title mb-2">Learning Minutes by Category</h3>
              <div style={{ width: '100%', height: 240 }}>
                <ResponsiveContainer>
                  <BarChart data={dash.learning_minutes_by_category}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                    <XAxis dataKey="label" stroke="var(--text-muted)" fontSize={12} />
                    <YAxis stroke="var(--text-muted)" fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="value" fill="var(--chart-2)" radius={[6, 6, 0, 0]} name="Minutes" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="card">
            <h3 className="card-title mb-2">14-Day Learning Activity Trend</h3>
            <div style={{ width: '100%', height: 240 }}>
              <ResponsiveContainer>
                <BarChart data={dash.activity_trend_14d}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                  <XAxis dataKey="date" tickFormatter={(v: string) => v.slice(5)} stroke="var(--text-muted)" fontSize={12} />
                  <YAxis stroke="var(--text-muted)" fontSize={12} />
                  <Tooltip />
                  <Bar dataKey="learning_minutes" fill="var(--chart-1)" radius={[5, 5, 0, 0]} name="Minutes" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}

      {tab === 'reviews' && (
        <div className="grid-main-aside">
          <form className="card" onSubmit={freezeReview}>
            <h3 className="card-title mb-3"><Lock size={16} /> Freeze New Periodic Review</h3>
            <div className="grid-2">
              <div className="field">
                <label className="field-label">Period Type</label>
                <select className="select" value={periodType} onChange={(e) => setPeriodType(e.target.value as 'monthly' | 'yearly')}>
                  <option value="monthly">Monthly Review</option>
                  <option value="yearly">Yearly Review</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label">{periodType === 'monthly' ? 'Month (YYYY-MM)' : 'Year (YYYY)'}</label>
                <input
                  className="input mono"
                  value={periodType === 'yearly' ? periodKey.slice(0, 4) : periodKey.slice(0, 7)}
                  onChange={(e) => setPeriodKey(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="field">
              <label className="field-label">Biggest Wins & Moments</label>
              <textarea className="textarea" value={wins} onChange={(e) => setWins(e.target.value)} placeholder="What worked exceptionally well this period?" />
            </div>
            <div className="field">
              <label className="field-label">Lessons & Next Adjustments</label>
              <textarea className="textarea" value={improvements} onChange={(e) => setImprovements(e.target.value)} placeholder="What will you simplify or prioritize next?" />
            </div>
            <button type="submit" className="btn btn-primary" disabled={writeFrozen}>
              <Snowflake size={14} /> Freeze Snapshot
            </button>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {reviews.length === 0 ? (
              <div className="card muted small">No frozen reviews captured yet.</div>
            ) : (
              reviews.map((r) => (
                <div key={r.id} className="card">
                  <div className="flex-between mb-2">
                    <div className="row-actions">
                      <strong className="mono">{r.period_key}</strong>
                      <span className="badge badge-accent">{r.period_type}</span>
                    </div>
                    <div className="row-actions">
                      <button type="button" className="btn btn-ghost btn-sm" disabled={writeFrozen} onClick={() => setEditingReview(r)} title="Edit reflection">
                        <Pencil size={13} />
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={writeFrozen} onClick={() => deleteReview(r.id)} title="Delete review">
                        <Trash2 size={13} color="var(--danger)" />
                      </button>
                    </div>
                  </div>
                  <div className="flex-row small tabular mb-2">
                    <span className="badge">{r.metrics.tasks_completed} done</span>
                    <span className="badge">{formatMinutes(r.metrics.learning_minutes)} learned</span>
                    <span className="badge">{r.metrics.diary_entries} diary</span>
                  </div>
                  {r.reflection?.wins && <p className="small" style={{ margin: '4px 0' }}><strong>Wins:</strong> {r.reflection.wins}</p>}
                  {r.reflection?.improvements && <p className="small muted" style={{ margin: '4px 0' }}><strong>Adjust:</strong> {r.reflection.improvements}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {editingReview && (
        <ModalDialog
          title={`Edit Reflection — ${editingReview.period_key}`}
          size="md"
          onClose={() => setEditingReview(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditingReview(null)}>Cancel</button>
              <button type="submit" form="edit-review-form" className="btn btn-primary" disabled={writeFrozen}>Save Reflection</button>
            </>
          }
        >
          <form id="edit-review-form" onSubmit={saveEditedReview}>
            <div className="field">
              <label className="field-label">Wins</label>
              <textarea
                className="textarea"
                value={editingReview.reflection?.wins ?? ''}
                onChange={(e) => setEditingReview({ ...editingReview, reflection: { ...editingReview.reflection, wins: e.target.value } })}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Improvements / Adjustments</label>
              <textarea
                className="textarea"
                value={editingReview.reflection?.improvements ?? ''}
                onChange={(e) => setEditingReview({ ...editingReview, reflection: { ...editingReview.reflection, improvements: e.target.value } })}
              />
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
};
