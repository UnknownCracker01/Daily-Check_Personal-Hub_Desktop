import React from 'react';
import { Compass, Keyboard, Play, Sparkles } from 'lucide-react';
import type { RouteId } from '../../src/types';

export interface TourStep {
  title: string;
  route: RouteId;
  body: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to Your Overview',
    route: 'overview',
    body: 'See clickable KPI cards, today’s focus tasks, unblocked roadmap steps, and your 10-day learning activity chart. No creation forms are duplicated here.',
  },
  {
    title: 'Manage All Tasks in One Home',
    route: 'tasks',
    body: 'Task Manager is the single owner for creating, editing, grouping, and visualizing tasks in List, Card, and interactive Gantt Timeline views.',
  },
  {
    title: 'Grow Skills with Offline Rubrics',
    route: 'skills',
    body: 'Track skill levels, attach verified https:// links or local files (PDF, DOC/DOCX, PNG/JPG/WEBP, TXT/MD), and manually check off prior-knowledge rubric levels.',
  },
  {
    title: 'Reflect in Your Daily Diary',
    route: 'diary',
    body: 'Capture warm daily reflections, mood, gratitude, takeaways, and a letter to tomorrow alongside your linked tasks and learning sessions.',
  },
  {
    title: 'Plan Visually with DAG Roadmaps',
    route: 'roadmap',
    body: 'Build roadmap.sh-style visual graphs with draggable nodes, branches/forks, prerequisite edges, cycle prevention, Undo/Save, and JSON/MD file import/export.',
  },
  {
    title: 'Guarded BYOK AI Agent',
    route: 'ai',
    body: 'Store provider keys inside your OS keychain. Read Mode has zero write access; Modify Mode shows Before/After diff cards with 1-click Undo.',
  },
  {
    title: 'Themes, Backups & Write-Freeze',
    route: 'settings',
    body: 'Switch among 5 distinct Fluent 2 themes, run Ask-First encrypted backups with Write-Freeze safety, and inspect older/newer backups with Setter.',
  },
];

export const DynamicTourOverlay: React.FC<{
  stepIndex: number;
  onNext: () => void;
  onPrev: () => void;
  onSkip: () => void;
}> = ({ stepIndex, onNext, onPrev, onSkip }) => {
  const step = TOUR_STEPS[stepIndex];
  if (!step) return null;
  const isLast = stepIndex === TOUR_STEPS.length - 1;
  return (
    <aside className="tour-card" aria-label="Interactive App Tour">
      <div className="flex-between mb-2">
        <span className="badge badge-accent">
          <Sparkles size={12} /> Tour {stepIndex + 1} / {TOUR_STEPS.length}
        </span>
        <button className="btn btn-ghost btn-sm" onClick={onSkip}>Skip tour</button>
      </div>
      <h4 style={{ margin: '6px 0' }}>{step.title}</h4>
      <p className="small muted" style={{ margin: '0 0 12px' }}>{step.body}</p>
      <div className="flex-between">
        <button className="btn btn-sm" disabled={stepIndex === 0} onClick={onPrev}>Back</button>
        <button className="btn btn-primary btn-sm" onClick={onNext}>
          {isLast ? 'Finish Tour' : 'Next Stop'}
        </button>
      </div>
    </aside>
  );
};

export const GuideView: React.FC<{ onStartTour: () => void }> = ({ onStartTour }) => (
  <div>
    <div className="page-header">
      <div>
        <h1 className="page-title">Guide & Shortcuts</h1>
        <p className="page-subtitle">Dynamic interactive product tour and quick static reference tips.</p>
      </div>
      <button className="btn btn-primary" onClick={onStartTour}>
        <Play size={15} /> Replay Interactive Tour
      </button>
    </div>

    <div className="grid-2">
      <div className="card">
        <h3 className="card-title mb-3"><Compass size={18} /> Tour Stops</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {TOUR_STEPS.map((s, idx) => (
            <div key={s.route} style={{ display: 'flex', gap: 10, paddingBottom: 8, borderBottom: '1px solid var(--border-subtle)' }}>
              <span className="badge badge-accent tabular">{idx + 1}</span>
              <div>
                <strong>{s.title}</strong>
                <div className="small muted">{s.body}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h3 className="card-title mb-3"><Keyboard size={18} /> Keyboard Shortcuts & Tips</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="flex-between">
            <span>Global Instant Search</span>
            <kbd className="badge mono">Ctrl / Cmd + K</kbd>
          </div>
          <div className="flex-between">
            <span>Manual Vault Lock</span>
            <kbd className="badge mono">Ctrl / Cmd + Shift + L</kbd>
          </div>
          <div className="flex-between">
            <span>Contextual Option Editor</span>
            <span className="small muted">Click “Manage options…” next to any dropdown</span>
          </div>
          <div className="flex-between">
            <span>Auto-Lock Protection</span>
            <span className="small muted">15 min idle + OS suspend / lock screen</span>
          </div>
          <div className="flex-between">
            <span>Backup Safety</span>
            <span className="small muted">Ask-First prompt + Write-Freeze Lock</span>
          </div>
        </div>
      </div>
    </div>
  </div>
);
