import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { THEMES } from '../../Frontend/src/types';
import { OverviewScreen } from '../../Frontend/CoreFeatures/Overview/OverviewScreen';
import { TaskManagerScreen } from '../../Frontend/CoreFeatures/TaskManager/TaskManagerScreen';
import { GuideView, TOUR_STEPS } from '../../Frontend/CoreFeatures/Guide/GuideView';
import { DropdownEditorDrawer, DropdownsScreen } from '../../Frontend/CoreFeatures/Dropdowns/DropdownEditorDrawer';
import { VaultGate } from '../../Frontend/CoreFeatures/SharedUI/VaultGate';
import { RubricScreen } from '../../Frontend/CoreFeatures/Rubric/RubricScreen';
import { RoadmapScreen } from '../../Frontend/CoreFeatures/Roadmap/RoadmapScreen';
import { SettingsScreen } from '../../Frontend/CoreFeatures/Settings/SettingsScreen';
import { PluginsScreen } from '../../Frontend/CoreFeatures/Plugins/PluginsScreen';
import { AIAgentScreen } from '../../Frontend/CoreFeatures/AIAgent/AIAgentScreen';
import { SkillsScreen } from '../../Frontend/CoreFeatures/Skills/SkillsScreen';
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

  it('enforces Confirm Passphrase match validation and mask toggle on VaultGate Create Workspace', () => {
    render(
      <VaultGate
        status={{ initialized: false, unlocked: false, schema_version: 3, write_freeze: { active: false } }}
        onUnlocked={() => {}}
        onError={() => {}}
      />,
    );

    const passInput = screen.getByLabelText('Master Passphrase (≥ 12 characters)') as HTMLInputElement;
    const confirmInput = screen.getByLabelText('Confirm Passphrase') as HTMLInputElement;
    const createBtn = screen.getByRole('button', { name: /Create Encrypted Workspace/i });

    expect(createBtn).toBeDisabled();
    fireEvent.change(passInput, { target: { value: 'super-strong-passphrase' } });
    fireEvent.change(confirmInput, { target: { value: 'different-passphrase!' } });
    expect(screen.getByText(/Passphrases do not match/i)).toBeInTheDocument();
    expect(createBtn).toBeDisabled();

    // Toggle mask visibility
    fireEvent.click(screen.getByLabelText('Show passphrase'));
    expect(passInput.type).toBe('text');

    fireEvent.change(confirmInput, { target: { value: 'super-strong-passphrase' } });
    expect(screen.getByText(/Passphrases match/i)).toBeInTheDocument();
    expect(createBtn).not.toBeDisabled();
  });

  it('enforces preset disable-only vs custom delete and friendly duplicate error in DropdownEditorDrawer', () => {
    const onError = vi.fn();
    setTestIpcBridge({
      invoke: async () => ({ id: '1', ok: true, data: {} }),
    });
    render(
      <DropdownEditorDrawer
        category="skill_category"
        options={[
          {
            id: 'p1',
            category: 'skill_category',
            value: 'Programming',
            label: 'Programming',
            color_token: 'chart-2',
            sort_order: 1,
            is_active: true,
            is_preset: true,
            usage_count: 2,
          },
          {
            id: 'c1',
            category: 'skill_category',
            value: 'Custom Track',
            label: 'Custom Track',
            color_token: 'accent',
            sort_order: 2,
            is_active: true,
            is_preset: false,
            usage_count: 0,
          },
        ]}
        onClose={() => {}}
        onChanged={() => {}}
        onError={onError}
      />,
    );

    // Preset has NO delete button; custom option DOES have Delete button
    expect(screen.queryByLabelText('Delete Programming')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Delete Custom Track')).toBeInTheDocument();

    // Typing duplicate "Programming" and clicking Add shows friendly inline message (never DB error)
    const addInput = screen.getByPlaceholderText(/Add new custom option/i);
    fireEvent.change(addInput, { target: { value: 'programming' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    expect(screen.getByText(/already exists/i)).toBeInTheDocument();
  });

  it('renders Rubric skill selector, read-only criteria notice, and manual check-off controls', async () => {
    setTestIpcBridge({
      invoke: async (op, payload) => {
        if (op === 'rubric.get') {
          return {
            id: '1',
            ok: true,
            data: {
              evaluation: {
                pack_id: 'general-mastery-v1',
                achieved_level: payload?.skill_id === 's2' ? 2 : 0,
                achieved_level_name: payload?.skill_id === 's2' ? 'Developing' : 'Unrated',
                total_sessions: 0,
                total_minutes: 0,
                total_projects: 0,
                total_evidence_links: 0,
                total_outcomes: 0,
                next_missing_criterion: null,
                recommended_offline_exercise: null,
                level_statuses: [1, 2].map((lvl) => ({
                  level: lvl,
                  name: lvl === 1 ? 'Beginner' : 'Developing',
                  satisfied: false,
                  auto_satisfied: false,
                  manual_completed: false,
                  evidence_link: '',
                  notes: '',
                  counted_toward_contiguous: false,
                  offline_exercise: 'Practice exercise',
                  checks: [{ label: 'Practice sessions', current: 0, required: lvl, passed: false }],
                })),
              },
            },
          };
        }
        return { id: '2', ok: true, data: {} };
      },
    });

    render(
      <RubricScreen
        skills={[
          { id: 's1', skill_name: 'Rust', category: 'Programming', sub_skills: [], current_level: 1, target_level: 4, priority: 'High', overall_status: 'Active', last_practiced: null, total_minutes: 0, progress_pct: 20, learning_resources: '', evidence_link: '', next_goal: '', confidence: 3, notes: '', archived: false, rev: 1, updated_at: '' },
          { id: 's2', skill_name: 'Linux', category: 'Systems', sub_skills: [], current_level: 2, target_level: 4, priority: 'Medium', overall_status: 'Active', last_practiced: null, total_minutes: 0, progress_pct: 40, learning_resources: '', evidence_link: '', next_goal: '', confidence: 3, notes: '', archived: false, rev: 1, updated_at: '' },
        ]}
        onError={() => {}}
      />,
    );

    expect(await screen.findByText(/Criteria Read-Only/i)).toBeInTheDocument();
    const selector = screen.getByLabelText('Select skill') as HTMLSelectElement;
    fireEvent.change(selector, { target: { value: 's2' } });
    expect(selector.value).toBe('s2');
    expect(await screen.findByText(/Mark Level 1 complete/i)).toBeInTheDocument();
  });

  it('removes raw JSON/MD paste textareas from Settings backup, Plugins, and Roadmap Builder', () => {
    setTestIpcBridge({
      invoke: async (op) => {
        if (op === 'settings.get') {
          return { id: '1', ok: true, data: { preferences: {}, health: { cipher_version: '4.6.0', quick_check_ok: true, foreign_keys_ok: true }, last_backup_at: null } };
        }
        if (op === 'storage.status') {
          return { id: '2', ok: true, data: { stored_file_count: 1, total_bytes: 1024, linked_skills: 1, linked_learning: 0, linked_rubrics: 0, total_links: 1, missing_file_ids: [] } };
        }
        if (op === 'plugins.list') return { id: '3', ok: true, data: [] };
        return { id: '4', ok: true, data: {} };
      },
    });

    const { container: settingsDom } = render(
      <SettingsScreen
        theme="fluent-warm-light"
        density="normal"
        writeFrozen={false}
        onThemeChange={() => {}}
        onDensityChange={() => {}}
        onRequestBackupExport={() => {}}
        onError={() => {}}
        onNotify={() => {}}
        onWorkspaceRestored={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: /Paired Backup & Restore/i }));
    expect(settingsDom.querySelector('textarea')).toBeNull();
    expect(screen.getByText(/Export Storage \(\.zip\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Import Storage \(\.zip\)/i)).toBeInTheDocument();

    const { container: pluginDom } = render(
      <PluginsScreen writeFrozen={false} onError={() => {}} onNotify={() => {}} />,
    );
    expect(pluginDom.querySelector('textarea')).toBeNull();

    const { container: roadmapDom } = render(
      <RoadmapScreen
        roadmaps={[
          {
            id: 'rm1',
            title: 'Builder Demo',
            description: 'Demo',
            status: 'active',
            nodes: [
              { id: 'n1', title: 'Start Node', description: '', required: true, completed: false, skill_id: null, estimated_minutes: 60, layer: 0, x: 200, y: 80 },
            ],
            edges: [],
            side_quests: [],
            forked_from_id: null,
            archived: false,
            rev: 1,
            analysis: {
              is_valid_dag: true,
              cycle_chain: [],
              topological_order: ['n1'],
              layered_nodes: [['n1']],
              next_unblocked: [],
              incomplete_ancestor_warnings: [],
              required_completed: 0,
              required_total: 1,
              progress_pct: 0,
            },
          },
        ]}
        skills={[]}
        writeFrozen={false}
        onRefresh={() => {}}
        onError={() => {}}
        onNotify={() => {}}
      />,
    );
    expect(roadmapDom.querySelector('textarea')).toBeNull();
    expect(screen.getByRole('button', { name: /Add Node/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Connect Edge/i })).toBeInTheDocument();
  });

  it('renders Multi-User Account Picker with preset badges, 80-day amber countdown warning, removal notice, and delete confirmation modal', async () => {
    const invoked: Array<{ op: string; payload?: Record<string, unknown> }> = [];
    setTestIpcBridge({
      invoke: async (op, payload) => {
        invoked.push({ op, payload });
        return { id: 'mock', ok: true, data: {} as never };
      },
    });

    render(
      <VaultGate
        status={{
          initialized: true,
          unlocked: false,
          schema_version: 3,
          write_freeze: { active: false },
          profiles: [
            {
              workspace_id: '01950000-0000-7000-8000-000000000001',
              display_name: 'Aryan College',
              preset: 'CollegeStudent',
              last_unlocked_ms: 1_750_000_000_000,
              inactivity_delete_days: 90,
              auto_delete_enabled: true,
              inactive_days: 80,
              days_remaining: 10,
              inactivity_warning: true,
            },
            {
              workspace_id: '01950000-0000-7000-8000-000000000002',
              display_name: 'Office Profile',
              preset: 'OfficeWorker',
              last_unlocked_ms: 1_756_000_000_000,
              inactivity_delete_days: 90,
              auto_delete_enabled: true,
              inactive_days: 2,
              days_remaining: 88,
              inactivity_warning: false,
            },
          ],
          removal_notices: [
            {
              workspace_id: '01950000-0000-7000-8000-000000000099',
              display_name: 'Old Guest',
              preset: 'SchoolStudent',
              inactive_days: 91,
              policy_days: 90,
              removed_at_ms: 1_757_000_000_000,
              message:
                'Profile "Old Guest" was automatically deleted after 91 days of inactivity (90-day inactivity auto-delete policy).',
            },
          ],
        }}
        onUnlocked={() => {}}
        onError={() => {}}
      />,
    );

    // Shows one-time expired profile cleanup notice
    expect(screen.getByText(/Old Guest/i)).toBeInTheDocument();
    expect(screen.getByText(/automatically deleted after 91 days/i)).toBeInTheDocument();

    // Shows profile cards, readable preset badges, and amber 10-day countdown badge
    expect(screen.getByText('Aryan College')).toBeInTheDocument();
    expect(screen.getByText('College Student')).toBeInTheDocument();
    expect(screen.getByText('Office Worker')).toBeInTheDocument();
    expect(screen.getByText(/Auto-deletes in 10 days/i)).toBeInTheDocument();

    // Open manual Delete Account modal -> permanently delete button stays disabled until BOTH passphrase AND checkbox are provided
    fireEvent.click(screen.getByLabelText('Delete account Office Profile'));
    const confirmDeleteBtn = screen.getByRole('button', { name: /Permanently Delete Account/i });
    expect(confirmDeleteBtn).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(confirmDeleteBtn).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Master Passphrase for Office Profile/i), {
      target: { value: 'office-pass-12345' },
    });
    expect(confirmDeleteBtn).not.toBeDisabled();
    fireEvent.click(screen.getByLabelText('Show delete verification secret'));
    expect((screen.getByLabelText(/Master Passphrase for Office Profile/i) as HTMLInputElement).type).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Clicking Sign In opens passphrase prompt scoped to that profile's workspace_id
    fireEvent.click(screen.getAllByRole('button', { name: /Sign In/i })[0]);
    expect(screen.getByText(/Forgot passphrase\? Recover with Key/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Master Passphrase'), {
      target: { value: 'college-passphrase-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign In to Workspace/i }));

    expect(invoked).toContainEqual({
      op: 'vault.unlock',
      payload: {
        workspace_id: '01950000-0000-7000-8000-000000000001',
        passphrase: 'college-passphrase-123',
      },
    });
  });

  it('keeps continuous focus on modal inputs across sequential keystrokes (TaskManager & Skills)', () => {
    render(
      <TaskManagerScreen
        tasks={[]}
        skills={[]}
        options={[]}
        writeFrozen={false}
        onRefresh={() => {}}
        onManageDropdown={() => {}}
        onError={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Add Task/i }));
    const nameInput = screen.getByPlaceholderText(/Implement SQLCipher/i) as HTMLInputElement;
    nameInput.focus();
    expect(document.activeElement).toBe(nameInput);
    for (const nextVal of ['H', 'He', 'Hel', 'Hell', 'Hello']) {
      fireEvent.change(nameInput, { target: { value: nextVal } });
      expect(document.activeElement).toBe(nameInput);
    }
    expect(nameInput.value).toBe('Hello');

    const { unmount } = render(
      <SkillsScreen
        skills={[]}
        options={[]}
        writeFrozen={false}
        onRefresh={() => {}}
        onManageDropdown={() => {}}
        onOpenRubric={() => {}}
        onError={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Add Skill/i }));
    const skillInput = screen.getByPlaceholderText(/Rust Systems Programming/i) as HTMLInputElement;
    skillInput.focus();
    fireEvent.change(skillInput, { target: { value: 'R' } });
    expect(document.activeElement).toBe(skillInput);
    fireEvent.change(skillInput, { target: { value: 'Ru' } });
    expect(document.activeElement).toBe(skillInput);
    unmount();
  });

  it('shows Copy button with Copied! feedback beside Recovery Key and disables Add Plugin button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    setTestIpcBridge({
      invoke: async (op) => {
        if (op === 'vault.create') {
          return { id: '1', ok: true, data: { recovery_key_once: 'ABCD-EFGH-IJKL-MNOP' } };
        }
        if (op === 'plugins.list') return { id: '2', ok: true, data: [] };
        return { id: '3', ok: true, data: {} };
      },
    });

    render(
      <VaultGate
        status={{ initialized: false, unlocked: false, schema_version: 3, write_freeze: { active: false } }}
        onUnlocked={() => {}}
        onError={() => {}}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText(/Alex Morgan/i), { target: { value: 'Alex' } });
    fireEvent.change(screen.getByLabelText('Master Passphrase (≥ 12 characters)'), { target: { value: 'my-strong-passphrase-1' } });
    fireEvent.change(screen.getByLabelText('Confirm Passphrase'), { target: { value: 'my-strong-passphrase-1' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Encrypted Workspace/i }));

    expect(await screen.findByText('ABCD-EFGH-IJKL-MNOP')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Copy recovery key/i }));
    expect(writeText).toHaveBeenCalledWith('ABCD-EFGH-IJKL-MNOP');
    expect(await screen.findByText('Copied!')).toBeInTheDocument();

    render(<PluginsScreen writeFrozen={false} onError={() => {}} onNotify={() => {}} />);
    const addPluginBtn = screen.getByRole('button', { name: /Add Plugin/i });
    expect(addPluginBtn).toBeDisabled();
    expect(screen.getByText(/Plugin installation is paused until v1 plugins are published\./i)).toBeInTheDocument();
  });

  it('groups Dropdown Manager by Page Name with Synced with badges and shows AI Keys Pre-Flight banner', async () => {
    setTestIpcBridge({
      invoke: async (op) => {
        if (op === 'ai.status') {
          return {
            id: '1',
            ok: true,
            data: {
              providers: [
                { provider: 'gemini', configured: false, masked_id: null },
                { provider: 'openai', configured: false, masked_id: null },
                { provider: 'anthropic', configured: false, masked_id: null },
              ],
              catalog: {
                gemini: {
                  display_name: 'Google Gemini',
                  default_model: 'models/gemini-3.8-flash',
                  selected_model: 'models/gemini-3.8-flash',
                  models: ['models/gemini-3.8-flash', 'models/gemini-2.5-flash'],
                },
                openai: {
                  display_name: 'OpenAI',
                  default_model: 'gpt-4.1-mini',
                  selected_model: 'gpt-4.1-mini',
                  models: ['gpt-4.1-mini'],
                },
                anthropic: {
                  display_name: 'Anthropic',
                  default_model: 'claude-sonnet-4-6',
                  selected_model: 'claude-sonnet-4-6',
                  models: ['claude-sonnet-4-6'],
                },
              },
            },
          };
        }
        if (op === 'ai.proposals.list') return { id: '2', ok: true, data: [] };
        if (op === 'ai.usage.summary') {
          return { id: '3', ok: true, data: { total_requests: 0, total_input_tokens: 0, total_output_tokens: 0, total_estimated_cost_micro_usd: 0, by_provider: [], recent_entries: [] } };
        }
        return { id: '4', ok: true, data: {} };
      },
    });

    render(
      <DropdownsScreen
        options={[
          { id: 'o1', category: 'priority', value: 'High', label: 'High', color_token: 'warning', sort_order: 1, is_active: true, is_preset: true, usage_count: 4 },
        ]}
        writeFrozen={false}
        onChanged={() => {}}
        onError={() => {}}
      />,
    );
    const nav = within(screen.getByLabelText('Dropdowns grouped by page'));
    expect(nav.getByText('Task Manager')).toBeInTheDocument();
    expect(nav.getByText('Skills')).toBeInTheDocument();
    expect(nav.getByText('Learning History')).toBeInTheDocument();
    expect(nav.getByText('Diary')).toBeInTheDocument();
    expect(nav.getByText('Planners')).toBeInTheDocument();
    fireEvent.click(nav.getAllByRole('button', { name: /Priority/i })[0]);
    expect(screen.getByText(/Synced with: Skills, Overview, Analytics & Reviews/i)).toBeInTheDocument();

    render(
      <AIAgentScreen
        writeFrozen={false}
        onWorkspaceMutated={() => {}}
        onError={() => {}}
        onNotify={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Keys$/i }));
    expect(await screen.findByText(/ChatGPT Plus\/Pro, Gemini Pro, and Claude Pro subscriptions are separate from API billing/i)).toBeInTheDocument();
    expect((await screen.findAllByDisplayValue('models/gemini-3.8-flash')).length).toBeGreaterThanOrEqual(1);
    expect((await screen.findAllByDisplayValue('claude-sonnet-4-6')).length).toBeGreaterThanOrEqual(1);
  });

  it('supports Roadmap segregated side panel, Fullscreen + Esc, pinch zoom, and node hover toolbar', () => {
    render(
      <RoadmapScreen
        roadmaps={[
          {
            id: 'rm-rich',
            title: 'Rich Roadmap',
            description: 'Demo',
            status: 'active',
            nodes: [
              { id: 'n1', title: 'Core Step', description: '', required: true, completed: false, status: 'not_started', skill_id: null, estimated_minutes: 60, layer: 0, x: 200, y: 80 },
              { id: 'n2', title: 'Optional Branch', description: '', required: false, completed: false, status: 'in_progress', skill_id: null, estimated_minutes: 90, layer: 1, x: 460, y: 200 },
              { id: 'n3', title: 'Loose Thought', description: '', required: false, completed: false, status: 'not_started', skill_id: null, estimated_minutes: 30, layer: 0, x: 760, y: 80 },
            ],
            edges: [{ from: 'n1', to: 'n2', kind: 'branch' }],
            side_quests: [{ id: 'sq1', title: 'Watch talk', notes: '', completed: false, skill_id: null }],
            forked_from_id: null,
            archived: false,
            rev: 1,
            analysis: {
              is_valid_dag: true,
              cycle_chain: [],
              topological_order: ['n1', 'n2', 'n3'],
              layered_nodes: [['n1', 'n3'], ['n2']],
              next_unblocked: [],
              incomplete_ancestor_warnings: [],
              required_completed: 0,
              required_total: 1,
              progress_pct: 0,
            },
          },
        ]}
        skills={[]}
        tasks={[]}
        writeFrozen={false}
        onRefresh={() => {}}
        onError={() => {}}
        onNotify={() => {}}
      />,
    );

    // Segregated outline panel groups
    expect(screen.getByText('Required Path')).toBeInTheDocument();
    expect(screen.getByText('Optional / Branches')).toBeInTheDocument();
    expect(screen.getByText('Unconnected')).toBeInTheDocument();
    expect(screen.getByText('Off-Roadmap Side Quests')).toBeInTheDocument();

    // True Fullscreen toggle + Esc exit
    fireEvent.click(screen.getByRole('button', { name: /Enter Fullscreen/i }));
    expect(screen.getByRole('button', { name: /Exit Fullscreen/i })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: /Enter Fullscreen/i })).toBeInTheDocument();

    // Pinch zoom via wheel + ctrlKey
    const canvas = screen.getByLabelText('Interactive roadmap canvas');
    fireEvent.wheel(canvas, { ctrlKey: true, deltaY: -100, clientX: 200, clientY: 200 });
    expect(screen.queryByText('92%')).not.toBeInTheDocument();

    // Hover node reveals floating action bar
    const nodeCard = screen.getAllByText('Core Step')[0].closest('.roadmap-node-card')!;
    fireEvent.mouseEnter(nodeCard);
    expect(screen.getByRole('toolbar', { name: /Actions for Core Step/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cycle Status' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Link Skill/Task' })).toBeInTheDocument();
  });
});
