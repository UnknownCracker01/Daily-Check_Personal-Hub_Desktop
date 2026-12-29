export type ThemeId =
  | 'fluent-warm-light'
  | 'fluent-warm-dark'
  | 'fluent-cool-paper'
  | 'soft-lavender'
  | 'high-contrast-ink';

export type RouteId =
  | 'overview'
  | 'tasks'
  | 'skills'
  | 'rubric'
  | 'learning'
  | 'diary'
  | 'planners'
  | 'roadmap'
  | 'analytics'
  | 'ai'
  | 'dropdowns'
  | 'settings'
  | 'plugins'
  | 'guide';

export interface UserErrorPayload {
  code: string;
  message: string;
  remediation: string;
  field_hints?: Record<string, string>;
  retry_after_seconds?: number;
}

export interface IpcResult<T = unknown> {
  id: string;
  ok: boolean;
  data?: T;
  error?: UserErrorPayload;
}

export interface WriteFreezeStatus {
  active: boolean;
  reason?: string | null;
  started_at?: string | null;
}

export interface ProfileStatusView {
  workspace_id: string;
  display_name: string;
  preset: 'OfficeWorker' | 'SchoolStudent' | 'CollegeStudent' | string;
  last_unlocked_ms: number;
  inactivity_delete_days: number;
  auto_delete_enabled: boolean;
  inactive_days: number;
  days_remaining: number | null;
  inactivity_warning: boolean;
}

export interface ExpiredWorkspaceNotice {
  workspace_id: string;
  display_name: string;
  preset: string;
  inactive_days: number;
  policy_days: number;
  removed_at_ms: number;
  message: string;
}

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
  active_workspace_id?: string | null;
  schema_version: number;
  write_freeze: WriteFreezeStatus;
  workspace?: {
    workspace_id: string;
    workspace_name: string;
    owner_name: string;
    key_epoch: number;
  } | null;
  profiles?: ProfileStatusView[];
  removal_notices?: ExpiredWorkspaceNotice[];
  custom_css_policy?: {
    enabled: boolean;
    status?: string;
    reason?: string;
  };
}

export interface TaskDependency {
  task_id: string;
  lag_days: number;
}

export interface TaskRecord {
  id: string;
  task_name: string;
  task_kind: 'core' | 'child_daily' | 'independent_daily';
  parent_task_id: string | null;
  skill_id: string | null;
  area: string;
  task_type: string;
  priority: string;
  status: string;
  start_date: string | null;
  due_date: string | null;
  estimated_minutes: number;
  actual_minutes: number;
  progress_pct: number;
  energy_level: string;
  preferred_time: string;
  next_action: string;
  depends_on: TaskDependency[];
  dependency_status: 'ready' | 'blocked';
  notes: string;
  archived: boolean;
  rev: number;
  updated_at: string;
  has_children: boolean;
  child_count: number;
}

export interface CascadeMoveItem {
  task_id: string;
  task_name: string;
  old_start_date: string | null;
  new_start_date: string | null;
  old_due_date: string | null;
  new_due_date: string | null;
}

export interface SkillRecord {
  id: string;
  skill_name: string;
  category: string;
  sub_skills: string[];
  current_level: number;
  target_level: number;
  priority: string;
  overall_status: string;
  last_practiced: string | null;
  total_minutes: number;
  progress_pct: number;
  learning_resources: string;
  evidence_link: string;
  next_goal: string;
  confidence: number;
  notes: string;
  archived: boolean;
  rev: number;
  updated_at: string;
}

export interface LearningRecord {
  id: string;
  skill_id: string;
  task_id: string | null;
  activity_focus: string;
  activity_type: string;
  resource_type: string;
  learning_mode: string;
  start_date: string;
  end_date: string;
  minutes_spent: number;
  what_worked_on: string;
  what_learned: string;
  practice_project: string;
  evidence_link: string;
  outcome: string;
  next_action: string;
  notes: string;
  rev: number;
  updated_at: string;
}

export interface DiaryEntry {
  id: string;
  entry_date: string;
  headline: string;
  mood: string;
  daily_intention: string;
  narrative: string;
  events_text: string;
  key_takeaways: string;
  gratitude: string;
  tomorrow_letter: string;
  archived: boolean;
  rev: number;
  updated_at: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  event_date: string;
  start_time: string;
  end_time: string;
  category: string;
  notes: string;
}

export interface DropdownOption {
  id: string;
  category: string;
  value: string;
  label: string;
  color_token: string;
  sort_order: number;
  is_active: boolean;
  is_disabled?: boolean;
  is_preset: boolean;
  usage_count: number;
}

export interface EvidenceFileMeta {
  id: string;
  uri: string;
  stored_filename: string;
  display_name: string;
  extension: string;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  created_at: string;
}

export interface EvidencePreviewResult {
  meta: EvidenceFileMeta;
  preview_kind: 'text' | 'image' | 'document';
  text_content?: string;
  data_url?: string;
  can_open_external: boolean;
}

export interface StorageLinkStatus {
  stored_file_count: number;
  total_bytes: number;
  linked_skills: number;
  linked_learning: number;
  linked_rubrics: number;
  total_links: number;
  missing_file_ids: string[];
}

export interface RoadmapNode {
  id: string;
  title: string;
  description: string;
  required: boolean;
  completed: boolean;
  level?: 'foundation' | 'core' | 'advanced' | 'optional' | string;
  status?: 'not_started' | 'in_progress' | 'completed' | string;
  skill_id: string | null;
  task_id?: string | null;
  estimated_minutes: number;
  layer: number;
  x?: number | null;
  y?: number | null;
}

export interface RoadmapEdge {
  from: string;
  to: string;
  kind?: 'prerequisite' | 'branch' | string;
}

export interface SideQuest {
  id: string;
  title: string;
  notes: string;
  completed: boolean;
  skill_id: string | null;
}

export interface RoadmapView {
  id: string;
  title: string;
  description: string;
  status: string;
  nodes: RoadmapNode[];
  edges: RoadmapEdge[];
  side_quests: SideQuest[];
  forked_from_id: string | null;
  archived: boolean;
  rev: number;
  analysis: {
    is_valid_dag: boolean;
    cycle_chain: string[];
    topological_order: string[];
    layered_nodes: string[][];
    next_unblocked: RoadmapNode[];
    incomplete_ancestor_warnings: string[];
    required_completed: number;
    required_total: number;
    progress_pct: number;
  };
}

export interface RubricEvaluation {
  pack_id: string;
  achieved_level: number;
  achieved_level_name: string;
  progress_pct?: number;
  manual_levels?: number[];
  total_sessions: number;
  total_minutes: number;
  total_projects: number;
  total_evidence_links: number;
  total_outcomes: number;
  next_missing_criterion: string | null;
  recommended_offline_exercise: string | null;
  level_statuses: Array<{
    level: number;
    name: string;
    satisfied: boolean;
    auto_satisfied?: boolean;
    manual_completed?: boolean;
    evidence_link?: string;
    notes?: string;
    counted_toward_contiguous: boolean;
    offline_exercise: string;
    checks: Array<{
      label: string;
      current: number;
      required: number;
      passed: boolean;
    }>;
  }>;
}

export interface AnalyticsDashboard {
  active_tasks: number;
  completed_tasks: number;
  overdue_tasks: number;
  completion_rate_bps: number;
  total_learning_minutes: number;
  total_estimated_minutes: number;
  total_actual_minutes: number;
  diary_entries_count: number;
  diary_streak_days: number;
  tasks_by_priority: Array<{ label: string; value: number }>;
  tasks_by_status: Array<{ label: string; value: number }>;
  tasks_by_area: Array<{ label: string; value: number }>;
  learning_minutes_by_category: Array<{ label: string; value: number }>;
  mood_distribution: Array<{ label: string; value: number }>;
  activity_trend_10d: Array<{ date: string; learning_minutes: number; has_diary: boolean }>;
  activity_trend_14d: Array<{ date: string; learning_minutes: number; has_diary: boolean }>;
}

export interface OverviewView {
  active_tasks: number;
  overdue_tasks: number;
  active_skills: number;
  total_learning_minutes: number;
  completion_rate_bps: number;
  monthly_completion_pct: number;
  yearly_completion_pct: number;
  todays_focus_tasks: TaskRecord[];
  upcoming_events: CalendarEvent[];
  next_unblocked_steps: Array<{
    roadmap_id: string;
    roadmap_title: string;
    node_id: string;
    title: string;
    estimated_minutes: number;
  }>;
  activity_trend_10d: Array<{ date: string; learning_minutes: number; has_diary: boolean }>;
  diary_streak_days: number;
}

export interface MigrationPreview {
  source_version: number;
  target_version: number;
  direction: 'same_version' | 'upgrade' | 'downgrade';
  requires_confirmation: boolean;
  summary_message: string;
  collection_diffs: Array<{
    collection: string;
    added_columns: string[];
    removed_columns: string[];
    renamed_columns: Array<[string, string]>;
  }>;
  record_counts: Record<string, number>;
}

export interface SearchHit {
  entity: string;
  id: string;
  title: string;
  snippet: string;
  route: RouteId;
}

export interface AiProposal {
  id: string;
  provider: string;
  model: string;
  summary: string;
  diff_cards: Array<{
    entity: string;
    target_id: string;
    operation: string;
    before: unknown;
    after: unknown;
  }>;
  digest_sha256: string;
  status: string;
  undo_snapshot_id: string | null;
  created_at: string;
  expires_at: string;
  resolved_at: string | null;
}

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  description: string;
  swatch: [string, string, string];
  contrast: string;
}

export const THEMES: ThemeMeta[] = [
  {
    id: 'fluent-warm-light',
    name: 'Fluent Warm Light',
    description: 'Alabaster paper, warm Mica surface & burnished copper accent.',
    swatch: ['#f7f3ee', '#fffdf9', '#b5542b'],
    contrast: 'WCAG AA+',
  },
  {
    id: 'fluent-warm-dark',
    name: 'Fluent Warm Dark',
    description: 'Deep espresso canvas, walnut elevation & luminous amber.',
    swatch: ['#191411', '#251e19', '#e88e5a'],
    contrast: 'WCAG AA+',
  },
  {
    id: 'fluent-cool-paper',
    name: 'Fluent Cool Paper',
    description: 'Crisp slate/off-white canvas & calm cobalt blue accent.',
    swatch: ['#f2f5f9', '#ffffff', '#1d5fb8'],
    contrast: 'WCAG AA+',
  },
  {
    id: 'soft-lavender',
    name: 'Soft Lavender',
    description: 'Gentle warm-violet canvas & muted plum/indigo accent.',
    swatch: ['#f5f2fa', '#fefcff', '#6c43a3'],
    contrast: 'WCAG AA+',
  },
  {
    id: 'high-contrast-ink',
    name: 'High Contrast Ink',
    description: 'Ultra-crisp monochrome canvas & vivid focus blue.',
    swatch: ['#ffffff', '#000000', '#0044cc'],
    contrast: 'WCAG AAA',
  },
];

export const ROUTE_LABELS: Record<RouteId, { label: string; group: string }> = {
  overview: { label: 'Overview', group: 'Home' },
  tasks: { label: 'Task Manager', group: 'Plan' },
  planners: { label: 'Planners', group: 'Plan' },
  skills: { label: 'Skills', group: 'Grow' },
  rubric: { label: 'Rubric', group: 'Grow' },
  learning: { label: 'Learning History', group: 'Grow' },
  roadmap: { label: 'Roadmap', group: 'Grow' },
  diary: { label: 'Diary', group: 'Reflect' },
  analytics: { label: 'Analytics & Reviews', group: 'Intelligence' },
  ai: { label: 'AI Agent', group: 'Intelligence' },
  dropdowns: { label: 'Dropdowns', group: 'System' },
  plugins: { label: 'Plugins', group: 'System' },
  settings: { label: 'Settings', group: 'System' },
  guide: { label: 'Guide', group: 'System' },
};

export const formatBytes = (bytes: number): string => {
  const safe = Math.max(0, bytes);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
};

export const formatMinutes = (mins: number): string => {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
};

export const todayIso = (): string => new Date().toISOString().slice(0, 10);

export function resolveOptionLabel(
  options: DropdownOption[],
  category: string,
  rawValue: string,
): string {
  return options.find((o) => o.category === category && o.value === rawValue)?.label ?? rawValue;
}
