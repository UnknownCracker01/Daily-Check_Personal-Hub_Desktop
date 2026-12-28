use crate::db_err;
use daily_check_error::AppResult;
use daily_check_setter::CURRENT_SCHEMA_VERSION;
use rusqlite::Connection;

pub const SCHEMA_V3_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS workspace_meta (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY NOT NULL,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dropdown_options (
    id TEXT PRIMARY KEY NOT NULL,
    category TEXT NOT NULL,
    value TEXT NOT NULL,
    label TEXT NOT NULL,
    color_token TEXT NOT NULL DEFAULT 'accent',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    is_preset INTEGER NOT NULL DEFAULT 0,
    UNIQUE(category, value)
);

CREATE TABLE IF NOT EXISTS skills (
    id TEXT PRIMARY KEY NOT NULL,
    skill_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    sub_skills_json TEXT NOT NULL DEFAULT '[]',
    current_level INTEGER NOT NULL DEFAULT 1,
    target_level INTEGER NOT NULL DEFAULT 4,
    priority TEXT NOT NULL DEFAULT 'Medium',
    overall_status TEXT NOT NULL DEFAULT 'Active',
    last_practiced TEXT,
    total_minutes INTEGER NOT NULL DEFAULT 0,
    progress_pct INTEGER NOT NULL DEFAULT 0,
    learning_resources TEXT NOT NULL DEFAULT '',
    evidence_link TEXT NOT NULL DEFAULT '',
    next_goal TEXT NOT NULL DEFAULT '',
    confidence INTEGER NOT NULL DEFAULT 3,
    notes TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY NOT NULL,
    task_name TEXT NOT NULL,
    task_kind TEXT NOT NULL DEFAULT 'independent_daily',
    parent_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    skill_id TEXT REFERENCES skills(id) ON DELETE SET NULL,
    area TEXT NOT NULL DEFAULT 'Work',
    task_type TEXT NOT NULL DEFAULT 'Deliverable',
    priority TEXT NOT NULL DEFAULT 'Medium',
    status TEXT NOT NULL DEFAULT 'Not Started',
    start_date TEXT,
    due_date TEXT,
    estimated_minutes INTEGER NOT NULL DEFAULT 0,
    actual_minutes INTEGER NOT NULL DEFAULT 0,
    progress_pct INTEGER NOT NULL DEFAULT 0,
    energy_level TEXT NOT NULL DEFAULT 'Medium',
    preferred_time TEXT NOT NULL DEFAULT 'Morning',
    next_action TEXT NOT NULL DEFAULT '',
    depends_on_json TEXT NOT NULL DEFAULT '[]',
    dependency_status TEXT NOT NULL DEFAULT 'ready',
    notes TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_history (
    id TEXT PRIMARY KEY NOT NULL,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    activity_focus TEXT NOT NULL,
    activity_type TEXT NOT NULL DEFAULT 'Hands-On',
    resource_type TEXT NOT NULL DEFAULT 'Docs',
    learning_mode TEXT NOT NULL DEFAULT 'Solo',
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    minutes_spent INTEGER NOT NULL DEFAULT 0,
    what_worked_on TEXT NOT NULL DEFAULT '',
    what_learned TEXT NOT NULL DEFAULT '',
    practice_project TEXT NOT NULL DEFAULT '',
    evidence_link TEXT NOT NULL DEFAULT '',
    outcome TEXT NOT NULL DEFAULT '',
    next_action TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS diary_entries (
    id TEXT PRIMARY KEY NOT NULL,
    entry_date TEXT UNIQUE NOT NULL,
    headline TEXT NOT NULL DEFAULT '',
    mood TEXT NOT NULL DEFAULT 'Calm',
    daily_intention TEXT NOT NULL DEFAULT '',
    narrative TEXT NOT NULL DEFAULT '',
    events_text TEXT NOT NULL DEFAULT '',
    key_takeaways TEXT NOT NULL DEFAULT '',
    gratitude TEXT NOT NULL DEFAULT '',
    tomorrow_letter TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    event_date TEXT NOT NULL,
    start_time TEXT NOT NULL DEFAULT '',
    end_time TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'General',
    notes TEXT NOT NULL DEFAULT '',
    rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_plans (
    week_start_date TEXT PRIMARY KEY NOT NULL,
    main_focus TEXT NOT NULL DEFAULT '',
    priorities_json TEXT NOT NULL DEFAULT '[]',
    pinned_task_ids_json TEXT NOT NULL DEFAULT '[]',
    capacity_minutes INTEGER NOT NULL DEFAULT 2400,
    notes TEXT NOT NULL DEFAULT '',
    rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS monthly_plans (
    month_key TEXT PRIMARY KEY NOT NULL,
    main_focus TEXT NOT NULL DEFAULT '',
    goals_json TEXT NOT NULL DEFAULT '[]',
    focus_skill_ids_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roadmaps (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    nodes_json TEXT NOT NULL DEFAULT '[]',
    edges_json TEXT NOT NULL DEFAULT '[]',
    side_quests_json TEXT NOT NULL DEFAULT '[]',
    forked_from_id TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rubric_evaluations (
    id TEXT PRIMARY KEY NOT NULL,
    skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    pack_id TEXT NOT NULL,
    achieved_level INTEGER NOT NULL DEFAULT 0,
    level_statuses_json TEXT NOT NULL DEFAULT '[]',
    next_missing_criterion TEXT,
    evaluated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS periodic_reviews (
    id TEXT PRIMARY KEY NOT NULL,
    period_type TEXT NOT NULL,
    period_key TEXT NOT NULL,
    metrics_json TEXT NOT NULL,
    reflection_json TEXT NOT NULL DEFAULT '{}',
    frozen_at TEXT NOT NULL,
    UNIQUE(period_type, period_key)
);

CREATE TABLE IF NOT EXISTS undo_snapshots (
    id TEXT PRIMARY KEY NOT NULL,
    proposal_id TEXT,
    label TEXT NOT NULL,
    before_rows_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    undone_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_usage_ledger (
    id TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    mode TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    estimated_cost_micro_usd INTEGER NOT NULL DEFAULT 0,
    request_summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_proposals (
    id TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    summary TEXT NOT NULL,
    actions_json TEXT NOT NULL,
    diff_cards_json TEXT NOT NULL,
    digest_sha256 TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    undo_snapshot_id TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS plugins_registry (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    version TEXT NOT NULL,
    publisher_pubkey_hex TEXT NOT NULL,
    wasm_sha256_hex TEXT NOT NULL,
    wasm_bytes BLOB NOT NULL,
    manifest_raw_json TEXT NOT NULL,
    signature_hex TEXT NOT NULL,
    granted_permissions_json TEXT NOT NULL DEFAULT '[]',
    revoked INTEGER NOT NULL DEFAULT 0,
    installed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS evidence_files (
    id TEXT PRIMARY KEY NOT NULL,
    stored_filename TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    extension TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256_hex TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id);
CREATE INDEX IF NOT EXISTS idx_tasks_skill ON tasks(skill_id);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_learning_skill ON learning_history(skill_id);
CREATE INDEX IF NOT EXISTS idx_diary_date ON diary_entries(entry_date);
CREATE INDEX IF NOT EXISTS idx_events_date ON calendar_events(event_date);
CREATE INDEX IF NOT EXISTS idx_dropdowns_cat ON dropdown_options(category, sort_order);
"#;

pub fn run_migrations(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(SCHEMA_V3_SQL).map_err(db_err)?;
    let now = crate::now_iso_utc();
    conn.execute(
        "INSERT INTO workspace_meta (key, value, updated_at)
         VALUES ('schema_version', ?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![CURRENT_SCHEMA_VERSION.to_string(), now],
    )
    .map_err(db_err)?;
    Ok(())
}
