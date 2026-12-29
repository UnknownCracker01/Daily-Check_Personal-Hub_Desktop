import React from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  CalendarDays,
  CheckSquare,
  Clock,
  GitBranch,
  Flame,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import type { DropdownOption, OverviewView, RouteId } from '../../src/types';
import { formatMinutes, resolveOptionLabel } from '../../src/types';
import { OfflineImageSlot, ProgressBar } from '../SharedUI/Primitives';

export const OverviewScreen: React.FC<{
  data: OverviewView | null;
  options?: DropdownOption[];
  onNavigate: (route: RouteId, filterHint?: string) => void;
}> = ({ data, options = [], onNavigate }) => {
  if (!data) {
    return <div className="card muted">Loading your workspace overview…</div>;
  }

  const completionPct = Math.round(data.completion_rate_bps / 100);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">
            Your daily pulse across tasks, skills, roadmaps, and learning streaks. Click any card to jump directly to its owner view.
          </p>
        </div>
        <OfflineImageSlot filename="overview-banner.jpg" fallbackSvg="analytics-crest.svg" alt="Overview illustration" height={60} />
      </div>

      {/* 4 Clickable KPI Cards */}
      <div className="grid-4 mb-4">
        <button className="card kpi-card" onClick={() => onNavigate('tasks', 'active')}>
          <div className="flex-between" style={{ width: '100%' }}>
            <span className="kpi-label">Active Tasks</span>
            <CheckSquare size={18} color="var(--accent)" />
          </div>
          <span className="kpi-value tabular">{data.active_tasks}</span>
          <span className="small muted">Open Task Manager →</span>
        </button>

        <button className="card kpi-card" onClick={() => onNavigate('tasks', 'overdue')}>
          <div className="flex-between" style={{ width: '100%' }}>
            <span className="kpi-label">Overdue</span>
            <AlertCircle size={18} color={data.overdue_tasks > 0 ? 'var(--danger)' : 'var(--success)'} />
          </div>
          <span className="kpi-value tabular" style={{ color: data.overdue_tasks > 0 ? 'var(--danger)' : undefined }}>
            {data.overdue_tasks}
          </span>
          <span className="small muted">Review overdue items →</span>
        </button>

        <button className="card kpi-card" onClick={() => onNavigate('skills')}>
          <div className="flex-between" style={{ width: '100%' }}>
            <span className="kpi-label">Active Skills</span>
            <Award size={18} color="var(--chart-2)" />
          </div>
          <span className="kpi-value tabular">{data.active_skills}</span>
          <span className="small muted">Inspect skills & rubrics →</span>
        </button>

        <button className="card kpi-card" onClick={() => onNavigate('learning')}>
          <div className="flex-between" style={{ width: '100%' }}>
            <span className="kpi-label">Total Learning</span>
            <Clock size={18} color="var(--chart-3)" />
          </div>
          <span className="kpi-value tabular">{formatMinutes(data.total_learning_minutes)}</span>
          <span className="small muted">View learning history →</span>
        </button>
      </div>

      <div className="grid-main-aside mb-4">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title"><CheckSquare size={17} /> Today’s Focus & Due Tasks</h2>
            <button className="btn btn-sm" onClick={() => onNavigate('tasks')}>
              Manage in Task Manager <ArrowRight size={13} />
            </button>
          </div>
          {data.todays_focus_tasks.length === 0 ? (
            <p className="muted small">You are all caught up for today. Use Task Manager to plan upcoming priorities.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {data.todays_focus_tasks.map((t) => (
                <div
                  key={t.id}
                  onClick={() => onNavigate('tasks')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '9px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-surface-alt)',
                    cursor: 'pointer',
                  }}
                >
                  <div>
                    <strong>{t.task_name}</strong>
                    <div className="small muted">{resolveOptionLabel(options, 'area', t.area)} · {t.due_date ?? 'Unscheduled'}</div>
                  </div>
                  <div className="flex-row">
                    <span className={`badge ${t.priority === 'Critical' ? 'badge-danger' : t.priority === 'High' ? 'badge-warning' : 'badge-accent'}`}>
                      {resolveOptionLabel(options, 'priority', t.priority)}
                    </span>
                    <span className="badge tabular">{t.progress_pct}%</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title"><Flame size={17} /> Momentum</h2>
            <span className="badge badge-success tabular">{data.diary_streak_days}d diary streak</span>
          </div>
          <div className="mb-3">
            <ProgressBar value={completionPct} label="Overall Task Completion" />
          </div>
          <div className="grid-2 mb-3">
            <ProgressBar value={data.monthly_completion_pct} label="Monthly Completion" color="var(--chart-2)" />
            <ProgressBar value={data.yearly_completion_pct} label="Yearly Completion" color="var(--chart-3)" />
          </div>
          <div className="mt-4">
            <h3 className="small muted" style={{ margin: '0 0 8px', textTransform: 'uppercase' }}>
              Next Unblocked Roadmap Steps
            </h3>
            {data.next_unblocked_steps.length === 0 ? (
              <p className="small muted">Activate or import a roadmap to see unblocked next steps.</p>
            ) : (
              data.next_unblocked_steps.map((step) => (
                <div
                  key={step.node_id}
                  onClick={() => onNavigate('roadmap')}
                  className="flex-between small"
                  style={{ padding: '7px 0', borderBottom: '1px solid var(--border-subtle)', cursor: 'pointer' }}
                >
                  <span className="flex-row"><GitBranch size={13} color="var(--accent)" /> {step.title}</span>
                  <span className="muted tabular">{formatMinutes(step.estimated_minutes)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="grid-main-aside">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">10-Day Learning Activity (minutes)</h2>
            <button className="btn btn-ghost btn-sm" onClick={() => onNavigate('analytics')}>
              Full Analytics →
            </button>
          </div>
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer>
              <BarChart data={data.activity_trend_10d}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="date" tickFormatter={(v: string) => v.slice(5)} stroke="var(--text-muted)" fontSize={12} />
                <YAxis stroke="var(--text-muted)" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 8,
                    color: 'var(--text-primary)',
                  }}
                />
                <Bar dataKey="learning_minutes" fill="var(--chart-1)" radius={[6, 6, 0, 0]} name="Minutes" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title"><CalendarDays size={17} /> Upcoming Events</h2>
            <button className="btn btn-ghost btn-sm" onClick={() => onNavigate('planners')}>
              Planners →
            </button>
          </div>
          {data.upcoming_events.length === 0 ? (
            <p className="muted small">No upcoming events scheduled yet. Add events from Planners.</p>
          ) : (
            data.upcoming_events.map((ev) => (
              <div key={ev.id} className="flex-between small" style={{ padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                <div>
                  <strong>{ev.title}</strong>
                  <div className="muted">{ev.start_time || 'All day'} · {resolveOptionLabel(options, 'event_category', ev.category)}</div>
                </div>
                <span className="badge tabular">{ev.event_date}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
