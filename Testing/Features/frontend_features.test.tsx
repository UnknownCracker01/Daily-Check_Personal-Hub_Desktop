import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { THEMES } from '../../Frontend/src/types';
import { OverviewScreen } from '../../Frontend/CoreFeatures/Overview/OverviewScreen';
import { TaskManagerScreen } from '../../Frontend/CoreFeatures/TaskManager/TaskManagerScreen';
import { GuideView, TOUR_STEPS } from '../../Frontend/CoreFeatures/Guide/GuideView';
import { DropdownEditorDrawer } from '../../Frontend/CoreFeatures/Dropdowns/DropdownEditorDrawer';
import { setTestIpcBridge } from '../../Frontend/src/ipc/client';

globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

describe('Frontend Features & 5-Theme Fluent 2 Engine', () => {
  it('defines all 5 distinct WCAG-checked themes', () => {
    expect(THEMES).toHaveLength(5);
    const ids = THEMES.map((t) => t.id);
    expect(ids).toEqual([
      'fluent-warm-light',
      'fluent-warm-dark',
      'fluent-cool-paper',
      'soft-lavender',
      'high-contrast-ink',
    ]);
    const uniqueAccents = new Set(THEMES.map((t) => t.swatch[2]));
    expect(uniqueAccents.size).toBe(5);
  });

  it('renders Overview KPI cards that deep-link and contains NO duplicated Add Task form', () => {
    const onNavigate = vi.fn();
    render(
      <OverviewScreen
        onNavigate={onNavigate}
        data={{
          active_tasks: 7,
          overdue_tasks: 2,
          active_skills: 4,
          total_learning_minutes: 360,
          completion_rate_bps: 6500,
          monthly_completion_pct: 60,
          yearly_completion_pct: 75,
          todays_focus_tasks: [],
          upcoming_events: [],
          next_unblocked_steps: [],
          activity_trend_10d: [{ date: '2026-12-28', learning_minutes: 60, has_diary: true }],
          diary_streak_days: 5,
        }}
      />,
    );

    expect(screen.getByText('Active Tasks')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('Monthly Completion')).toBeInTheDocument();
    expect(screen.getByText('Yearly Completion')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Implement SQLCipher/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Overdue').closest('button')!);
    expect(onNavigate).toHaveBeenCalledWith('tasks', 'overdue');
  });

  it('switches TaskManagerScreen cleanly between List, Cards, and Gantt Timeline views', () => {
    const sampleTask = {
      id: 't1',
      task_name: 'Ship encrypted desktop hub',
      task_kind: 'independent_daily' as const,
      parent_task_id: null,
      skill_id: null,
      area: 'Work',
      task_type: 'Deliverable',
      priority: 'High',
      status: 'In Progress',
      start_date: '2026-12-27',
      due_date: '2026-12-30',
      estimated_minutes: 180,
      actual_minutes: 90,
      progress_pct: 50,
      energy_level: 'High',
      preferred_time: 'Morning',
      next_action: 'Run tests',
      depends_on: [],
      dependency_status: 'ready' as const,
      notes: '',
      archived: false,
      rev: 1,
      updated_at: '2026-12-28T00:00:00Z',
      has_children: false,
      child_count: 0,
    };

    render(
      <TaskManagerScreen
        tasks={[sampleTask]}
        skills={[]}
        options={[]}
        writeFrozen={false}
        onRefresh={() => {}}
        onManageDropdown={() => {}}
        onError={() => {}}
      />,
    );

    expect(screen.getByText('Ship encrypted desktop hub')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cards'));
    expect(screen.getByText('Edit')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Gantt'));
    expect(screen.getByText('Interactive Gantt Timeline')).toBeInTheDocument();
  });

  it('renders Guide tour with all stops and replay trigger', () => {
    const onStartTour = vi.fn();
    render(<GuideView onStartTour={onStartTour} />);
    expect(TOUR_STEPS.length).toBeGreaterThanOrEqual(6);
    fireEvent.click(screen.getByText(/Replay Interactive Tour/i));
    expect(onStartTour).toHaveBeenCalledTimes(1);
  });

  it('opens Contextual Dropdown Editor drawer without unmounting caller inputs', () => {
    setTestIpcBridge({
      invoke: async () => ({ id: '1', ok: true, data: {} }),
    });
    render(
      <div>
        <input aria-label="Unsaved task name" defaultValue="Draft task title" />
        <DropdownEditorDrawer
          category="area"
          options={[
            {
              id: 'o1',
              category: 'area',
              value: 'Work',
              label: 'Work & Projects',
              color_token: 'chart-1',
              sort_order: 1,
              is_active: true,
              is_preset: true,
              usage_count: 3,
            },
          ]}
          onClose={() => {}}
          onChanged={() => {}}
          onError={() => {}}
        />
      </div>,
    );
    expect(screen.getByDisplayValue('Draft task title')).toBeInTheDocument();
    expect(screen.getAllByText('Work & Projects').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Used in 3 record\(s\)/i)).toBeInTheDocument();
  });
});
