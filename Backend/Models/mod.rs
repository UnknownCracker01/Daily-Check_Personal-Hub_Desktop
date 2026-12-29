use daily_check_database::{db_err, now_iso_utc, today_civil_date};
use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::validators::evidence::validate_evidence_ref;
use daily_check_security::validators::text::{validate_safe_markdown, validate_text};
use jiff::civil::Date;
use jiff::ToSpan;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskDependency {
    pub task_id: String,
    #[serde(default)]
    pub lag_days: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskRecord {
    pub id: String,
    pub task_name: String,
    pub task_kind: String, // "core" | "child_daily" | "independent_daily"
    pub parent_task_id: Option<String>,
    pub skill_id: Option<String>,
    pub area: String,
    pub task_type: String,
    pub priority: String,
    pub status: String,
    pub start_date: Option<String>,
    pub due_date: Option<String>,
    pub estimated_minutes: i64,
    pub actual_minutes: i64,
    pub progress_pct: i64,
    pub energy_level: String,
    pub preferred_time: String,
    pub next_action: String,
    pub depends_on: Vec<TaskDependency>,
    pub dependency_status: String, // "ready" | "blocked"
    pub notes: String,
    pub archived: bool,
    pub rev: i64,
    pub updated_at: String,
    pub has_children: bool,
    pub child_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskInput {
    pub task_name: String,
    #[serde(default = "default_task_kind")]
    pub task_kind: String,
    #[serde(default)]
    pub parent_task_id: Option<String>,
    #[serde(default)]
    pub skill_id: Option<String>,
    #[serde(default)]
    pub area: String,
    #[serde(default)]
    pub task_type: String,
    #[serde(default)]
    pub priority: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub estimated_minutes: i64,
    #[serde(default)]
    pub actual_minutes: i64,
    #[serde(default)]
    pub progress_pct: i64,
    #[serde(default)]
    pub energy_level: String,
    #[serde(default)]
    pub preferred_time: String,
    #[serde(default)]
    pub next_action: String,
    #[serde(default)]
    pub depends_on: Vec<TaskDependency>,
    #[serde(default)]
    pub notes: String,
}

fn default_task_kind() -> String {
    "independent_daily".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CascadeMoveItem {
    pub task_id: String,
    pub task_name: String,
    pub old_start_date: Option<String>,
    pub new_start_date: Option<String>,
    pub old_due_date: Option<String>,
    pub new_due_date: Option<String>,
}

pub fn list_tasks(conn: &Connection, include_archived: bool) -> AppResult<Vec<TaskRecord>> {
    let sql = if include_archived {
        "SELECT id, task_name, task_kind, parent_task_id, skill_id, area, task_type, priority, status, start_date, due_date, estimated_minutes, actual_minutes, progress_pct, energy_level, preferred_time, next_action, depends_on_json, dependency_status, notes, archived, rev, updated_at FROM tasks ORDER BY COALESCE(due_date, '9999-12-31') ASC, updated_at DESC"
    } else {
        "SELECT id, task_name, task_kind, parent_task_id, skill_id, area, task_type, priority, status, start_date, due_date, estimated_minutes, actual_minutes, progress_pct, energy_level, preferred_time, next_action, depends_on_json, dependency_status, notes, archived, rev, updated_at FROM tasks WHERE archived = 0 ORDER BY COALESCE(due_date, '9999-12-31') ASC, updated_at DESC"
    };
    let mut stmt = conn.prepare(sql).map_err(db_err)?;
    let rows = stmt
        .query_map([], |row| {
            let deps_raw: String = row.get(17)?;
            let depends_on: Vec<TaskDependency> =
                serde_json::from_str(&deps_raw).unwrap_or_default();
            Ok(TaskRecord {
                id: row.get(0)?,
                task_name: row.get(1)?,
                task_kind: row.get(2)?,
                parent_task_id: row.get(3)?,
                skill_id: row.get(4)?,
                area: row.get(5)?,
                task_type: row.get(6)?,
                priority: row.get(7)?,
                status: row.get(8)?,
                start_date: row.get(9)?,
                due_date: row.get(10)?,
                estimated_minutes: row.get(11)?,
                actual_minutes: row.get(12)?,
                progress_pct: row.get(13)?,
                energy_level: row.get(14)?,
                preferred_time: row.get(15)?,
                next_action: row.get(16)?,
                depends_on,
                dependency_status: row.get(18)?,
                notes: row.get(19)?,
                archived: row.get::<_, i64>(20)? != 0,
                rev: row.get(21)?,
                updated_at: row.get(22)?,
                has_children: false,
                child_count: 0,
            })
        })
        .map_err(db_err)?;

    let mut tasks: Vec<TaskRecord> = rows.filter_map(Result::ok).collect();
    let mut child_counts: BTreeMap<String, usize> = BTreeMap::new();
    for t in &tasks {
        if !t.archived {
            if let Some(pid) = &t.parent_task_id {
                *child_counts.entry(pid.clone()).or_insert(0) += 1;
            }
        }
    }
    for t in &mut tasks {
        let count = *child_counts.get(&t.id).unwrap_or(&0);
        t.child_count = count;
        t.has_children = count > 0;
    }
    Ok(tasks)
}

pub fn create_task(conn: &Connection, mut input: TaskInput) -> AppResult<TaskRecord> {
    input.task_name = validate_text("task_name", &input.task_name, 200, true)?;
    input.notes = validate_safe_markdown("notes", &input.notes, 16_000)?;
    input.next_action = validate_text("next_action", &input.next_action, 300, false)?;

    // Child inheritance & strict 4-part hierarchy check (only 'core' tasks may have children)
    if let Some(pid) = input.parent_task_id.clone().filter(|s| !s.is_empty()) {
        let parent = conn
            .query_row(
                "SELECT task_kind, skill_id, priority, area FROM tasks WHERE id = ?1",
                params![pid],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, Option<String>>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                },
            )
            .map_err(|_| AppError::new(ErrorCode::NotFound, "Parent core task not found."))?;
        if parent.0 != "core" {
            return Err(AppError::new(
                ErrorCode::ValidationFailed,
                "Only Core Tasks can have child daily tasks.",
            ));
        }
        if input.skill_id.is_none() {
            input.skill_id = parent.1;
        }
        if input.priority.trim().is_empty() {
            input.priority = parent.2;
        }
        if input.area.trim().is_empty() {
            input.area = parent.3;
        }
        input.task_kind = "child_daily".to_string();
    }

    let id = Uuid::now_v7().to_string();
    let now = now_iso_utc();
    let area = if input.area.trim().is_empty() { "Work" } else { input.area.trim() };
    let task_type = if input.task_type.trim().is_empty() { "Deliverable" } else { input.task_type.trim() };
    let priority = if input.priority.trim().is_empty() { "Medium" } else { input.priority.trim() };
    let status = if input.status.trim().is_empty() { "Not Started" } else { input.status.trim() };
    let energy = if input.energy_level.trim().is_empty() { "Medium" } else { input.energy_level.trim() };
    let pref_time = if input.preferred_time.trim().is_empty() { "Morning" } else { input.preferred_time.trim() };
    let progress = input.progress_pct.clamp(0, 100);
    let deps_json = serde_json::to_string(&input.depends_on).unwrap_or_else(|_| "[]".into());

    assert_no_task_dependency_cycle(conn, &id, &input.depends_on)?;

    conn.execute(
        "INSERT INTO tasks
         (id, task_name, task_kind, parent_task_id, skill_id, area, task_type, priority, status, start_date, due_date, estimated_minutes, actual_minutes, progress_pct, energy_level, preferred_time, next_action, depends_on_json, dependency_status, notes, archived, rev, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, 'ready', ?19, 0, 1, ?20)",
        params![
            id,
            input.task_name,
            input.task_kind,
            input.parent_task_id.filter(|s| !s.is_empty()),
            input.skill_id.filter(|s| !s.is_empty()),
            area,
            task_type,
            priority,
            status,
            input.start_date.filter(|s| !s.is_empty()),
            input.due_date.filter(|s| !s.is_empty()),
            input.estimated_minutes.max(0),
            input.actual_minutes.max(0),
            progress,
            energy,
            pref_time,
            input.next_action,
            deps_json,
            input.notes,
            now
        ],
    )
    .map_err(db_err)?;

    recompute_task_rollups_and_deps(conn)?;
    list_tasks(conn, true)?
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| AppError::new(ErrorCode::InternalError, "Created task could not be read back."))
}

pub fn update_task(conn: &Connection, id: &str, mut input: TaskInput) -> AppResult<TaskRecord> {
    input.task_name = validate_text("task_name", &input.task_name, 200, true)?;
    input.notes = validate_safe_markdown("notes", &input.notes, 16_000)?;
    input.next_action = validate_text("next_action", &input.next_action, 300, false)?;

    assert_no_task_dependency_cycle(conn, id, &input.depends_on)?;
    if input.parent_task_id.as_deref() == Some(id) {
        return Err(AppError::new(
            ErrorCode::CycleDetected,
            "A task cannot be its own parent.",
        ));
    }
    if let Some(pid) = input.parent_task_id.clone().filter(|s| !s.is_empty()) {
        let parent_kind: String = conn
            .query_row("SELECT task_kind FROM tasks WHERE id = ?1", params![pid], |r| r.get(0))
            .map_err(|_| AppError::new(ErrorCode::NotFound, "Parent core task not found."))?;
        if parent_kind != "core" {
            return Err(AppError::new(
                ErrorCode::ValidationFailed,
                "Only Core Tasks can have child daily tasks.",
            ));
        }
        input.task_kind = "child_daily".to_string();
    }
    let active_children: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM tasks WHERE parent_task_id = ?1 AND archived = 0",
            params![id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if active_children > 0 && input.task_kind != "core" {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "Cannot change a Core Task with active child tasks to a non-core task kind.",
        ));
    }

    let now = now_iso_utc();
    let deps_json = serde_json::to_string(&input.depends_on).unwrap_or_else(|_| "[]".into());
    let changed = conn
        .execute(
            "UPDATE tasks SET
                task_name = ?1,
                task_kind = ?2,
                parent_task_id = ?3,
                skill_id = ?4,
                area = ?5,
                task_type = ?6,
                priority = ?7,
                status = ?8,
                start_date = ?9,
                due_date = ?10,
                estimated_minutes = ?11,
                actual_minutes = ?12,
                progress_pct = ?13,
                energy_level = ?14,
                preferred_time = ?15,
                next_action = ?16,
                depends_on_json = ?17,
                notes = ?18,
                rev = rev + 1,
                updated_at = ?19
             WHERE id = ?20",
            params![
                input.task_name,
                input.task_kind,
                input.parent_task_id.filter(|s| !s.is_empty()),
                input.skill_id.filter(|s| !s.is_empty()),
                if input.area.trim().is_empty() { "Work" } else { input.area.trim() },
                if input.task_type.trim().is_empty() { "Deliverable" } else { input.task_type.trim() },
                if input.priority.trim().is_empty() { "Medium" } else { input.priority.trim() },
                if input.status.trim().is_empty() { "Not Started" } else { input.status.trim() },
                input.start_date.filter(|s| !s.is_empty()),
                input.due_date.filter(|s| !s.is_empty()),
                input.estimated_minutes.max(0),
                input.actual_minutes.max(0),
                input.progress_pct.clamp(0, 100),
                if input.energy_level.trim().is_empty() { "Medium" } else { input.energy_level.trim() },
                if input.preferred_time.trim().is_empty() { "Morning" } else { input.preferred_time.trim() },
                input.next_action,
                deps_json,
                input.notes,
                now,
                id
            ],
        )
        .map_err(db_err)?;

    if changed == 0 {
        return Err(AppError::new(ErrorCode::NotFound, "Task not found."));
    }

    recompute_task_rollups_and_deps(conn)?;
    list_tasks(conn, true)?
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "Task not found."))
}

pub fn duplicate_task(conn: &Connection, id: &str) -> AppResult<TaskRecord> {
    let orig = list_tasks(conn, true)?
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "Task not found."))?;
    create_task(
        conn,
        TaskInput {
            task_name: format!("{} (Copy)", orig.task_name),
            task_kind: orig.task_kind,
            parent_task_id: orig.parent_task_id,
            skill_id: orig.skill_id,
            area: orig.area,
            task_type: orig.task_type,
            priority: orig.priority,
            status: "Not Started".to_string(),
            start_date: orig.start_date,
            due_date: orig.due_date,
            estimated_minutes: orig.estimated_minutes,
            actual_minutes: 0,
            progress_pct: 0,
            energy_level: orig.energy_level,
            preferred_time: orig.preferred_time,
            next_action: orig.next_action,
            depends_on: vec![],
            notes: orig.notes,
        },
    )
}

pub fn archive_task(conn: &Connection, id: &str, archived: bool) -> AppResult<()> {
    let now = now_iso_utc();
    conn.execute(
        "UPDATE tasks SET archived = ?1, rev = rev + 1, updated_at = ?2 WHERE id = ?3",
        params![if archived { 1 } else { 0 }, now, id],
    )
    .map_err(db_err)?;
    recompute_task_rollups_and_deps(conn)?;
    Ok(())
}

pub fn delete_task(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])
        .map_err(db_err)?;
    recompute_task_rollups_and_deps(conn)?;
    Ok(())
}

fn assert_no_task_dependency_cycle(
    conn: &Connection,
    task_id: &str,
    new_deps: &[TaskDependency],
) -> AppResult<()> {
    let mut adj: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut stmt = conn
        .prepare("SELECT id, depends_on_json FROM tasks")
        .map_err(db_err)?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(db_err)?;
    for (id, raw) in rows.filter_map(Result::ok) {
        let deps: Vec<TaskDependency> = serde_json::from_str(&raw).unwrap_or_default();
        adj.insert(id, deps.into_iter().map(|d| d.task_id).collect());
    }
    adj.insert(
        task_id.to_string(),
        new_deps.iter().map(|d| d.task_id.clone()).collect(),
    );

    // DFS from task_id following dependency edges to see if we ever reach task_id again
    let mut visited = BTreeSet::new();
    let mut stack = vec![task_id.to_string()];
    while let Some(curr) = stack.pop() {
        if let Some(deps) = adj.get(&curr) {
            for dep_id in deps {
                if dep_id == task_id {
                    return Err(AppError::new(
                        ErrorCode::CycleDetected,
                        "Circular task dependency detected — a task cannot depend on itself directly or indirectly.",
                    ));
                }
                if visited.insert(dep_id.clone()) {
                    stack.push(dep_id.clone());
                }
            }
        }
    }
    Ok(())
}

/// Recomputes parent Core Task progress/status rollups from children AND dependency_status (`blocked`/`ready`).
pub fn recompute_task_rollups_and_deps(conn: &Connection) -> AppResult<()> {
    let tasks = list_tasks(conn, false)?;
    let mut children_by_parent: BTreeMap<String, Vec<&TaskRecord>> = BTreeMap::new();
    let status_map: BTreeMap<String, String> =
        tasks.iter().map(|t| (t.id.clone(), t.status.clone())).collect();

    for t in &tasks {
        if let Some(pid) = &t.parent_task_id {
            children_by_parent.entry(pid.clone()).or_default().push(t);
        }
    }

    // Roll up parent Core tasks that have children
    for (parent_id, children) in children_by_parent {
        if children.is_empty() {
            continue;
        }
        let total_progress: i64 = children.iter().map(|c| c.progress_pct.clamp(0, 100)).sum();
        let avg_progress = total_progress / (children.len() as i64);
        let total_est: i64 = children.iter().map(|c| c.estimated_minutes.max(0)).sum();
        let total_act: i64 = children.iter().map(|c| c.actual_minutes.max(0)).sum();

        let all_done = children
            .iter()
            .all(|c| matches!(c.status.as_str(), "Completed" | "Done" | "Submitted"));
        let any_blocked = children.iter().any(|c| c.status == "Blocked");
        let any_started = children
            .iter()
            .any(|c| !matches!(c.status.as_str(), "Not Started"));

        let rolled_status = if all_done {
            "Completed"
        } else if any_blocked {
            "Blocked"
        } else if any_started {
            "In Progress"
        } else {
            "Not Started"
        };

        conn.execute(
            "UPDATE tasks SET progress_pct = ?1, status = ?2, estimated_minutes = ?3, actual_minutes = ?4 WHERE id = ?5",
            params![avg_progress, rolled_status, total_est, total_act, parent_id],
        )
        .map_err(db_err)?;
    }

    // Update dependency_status (`blocked` if any prerequisite is not complete)
    for t in &tasks {
        let is_blocked = t.depends_on.iter().any(|dep| {
            status_map
                .get(&dep.task_id)
                .map(|st| !matches!(st.as_str(), "Completed" | "Done" | "Submitted"))
                .unwrap_or(false)
        });
        let dep_status = if is_blocked { "blocked" } else { "ready" };
        if dep_status != t.dependency_status {
            conn.execute(
                "UPDATE tasks SET dependency_status = ?1 WHERE id = ?2",
                params![dep_status, t.id],
            )
            .map_err(db_err)?;
        }
    }
    Ok(())
}

/// Computes topological finish-to-start cascade date shifts with lag_days when a prerequisite moves.
pub fn preview_cascade_moves(
    conn: &Connection,
    moved_task_id: &str,
    new_due_date: &str,
) -> AppResult<Vec<CascadeMoveItem>> {
    let tasks = list_tasks(conn, false)?;
    let mut by_id: BTreeMap<String, TaskRecord> =
        tasks.into_iter().map(|t| (t.id.clone(), t)).collect();
    let mut dependents: BTreeMap<String, Vec<(String, i64)>> = BTreeMap::new();
    for t in by_id.values() {
        for dep in &t.depends_on {
            dependents
                .entry(dep.task_id.clone())
                .or_default()
                .push((t.id.clone(), dep.lag_days));
        }
    }

    let moved_due = new_due_date.parse::<Date>().map_err(|_| {
        AppError::new(ErrorCode::ValidationFailed, "Invalid target due date (expected YYYY-MM-DD).")
    })?;
    if let Some(root) = by_id.get_mut(moved_task_id) {
        root.due_date = Some(moved_due.to_string());
    } else {
        return Err(AppError::new(ErrorCode::NotFound, "Task not found."));
    }

    let mut queue = VecDeque::new();
    queue.push_back((moved_task_id.to_string(), moved_due));
    let mut proposals: BTreeMap<String, CascadeMoveItem> = BTreeMap::new();

    while let Some((pred_id, pred_due)) = queue.pop_front() {
        let Some(children) = dependents.get(&pred_id) else {
            continue;
        };
        for (child_id, lag_days) in children {
            let Some(child) = by_id.get(child_id) else {
                continue;
            };
            let min_start = pred_due
                .checked_add((1 + *lag_days).days())
                .unwrap_or(pred_due);
            let curr_start = child.start_date.as_deref().and_then(|d| d.parse::<Date>().ok());
            let curr_due = child.due_date.as_deref().and_then(|d| d.parse::<Date>().ok());

            let needs_shift = curr_start.map(|s| s < min_start).unwrap_or(true);
            if needs_shift {
                let duration_days = match (curr_start, curr_due) {
                    (Some(s), Some(d)) => (d.since(s).ok().map(|sp| sp.get_days() as i64).unwrap_or(0)).max(0),
                    _ => 1,
                };
                let new_start = min_start;
                let new_due = new_start.checked_add(duration_days.days()).unwrap_or(new_start);
                proposals.insert(
                    child_id.clone(),
                    CascadeMoveItem {
                        task_id: child.id.clone(),
                        task_name: child.task_name.clone(),
                        old_start_date: child.start_date.clone(),
                        new_start_date: Some(new_start.to_string()),
                        old_due_date: child.due_date.clone(),
                        new_due_date: Some(new_due.to_string()),
                    },
                );
                queue.push_back((child_id.clone(), new_due));
            }
        }
    }

    Ok(proposals.into_values().collect())
}

pub fn apply_cascade_moves(conn: &Connection, moves: &[CascadeMoveItem]) -> AppResult<()> {
    let now = now_iso_utc();
    for m in moves {
        conn.execute(
            "UPDATE tasks SET start_date = ?1, due_date = ?2, rev = rev + 1, updated_at = ?3 WHERE id = ?4",
            params![m.new_start_date, m.new_due_date, now, m.task_id],
        )
        .map_err(db_err)?;
    }
    Ok(())
}

// =========================================================================
// Skills & Learning History
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillRecord {
    pub id: String,
    pub skill_name: String,
    pub category: String,
    pub sub_skills: Vec<String>,
    pub current_level: i64,
    pub target_level: i64,
    pub priority: String,
    pub overall_status: String,
    pub last_practiced: Option<String>,
    pub total_minutes: i64,
    pub progress_pct: i64,
    pub learning_resources: String,
    pub evidence_link: String,
    pub next_goal: String,
    pub confidence: i64,
    pub notes: String,
    pub archived: bool,
    pub rev: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillInput {
    pub skill_name: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub sub_skills: Vec<String>,
    #[serde(default = "one")]
    pub current_level: i64,
    #[serde(default = "four")]
    pub target_level: i64,
    #[serde(default)]
    pub priority: String,
    #[serde(default)]
    pub overall_status: String,
    #[serde(default)]
    pub progress_pct: i64,
    #[serde(default)]
    pub learning_resources: String,
    #[serde(default)]
    pub evidence_link: String,
    #[serde(default)]
    pub next_goal: String,
    #[serde(default = "three")]
    pub confidence: i64,
    #[serde(default)]
    pub notes: String,
}

fn one() -> i64 { 1 }
fn three() -> i64 { 3 }
fn four() -> i64 { 4 }

pub fn list_skills(conn: &Connection, include_archived: bool) -> AppResult<Vec<SkillRecord>> {
    let sql = if include_archived {
        "SELECT id, skill_name, category, sub_skills_json, current_level, target_level, priority, overall_status, last_practiced, total_minutes, progress_pct, learning_resources, evidence_link, next_goal, confidence, notes, archived, rev, updated_at FROM skills ORDER BY skill_name ASC"
    } else {
        "SELECT id, skill_name, category, sub_skills_json, current_level, target_level, priority, overall_status, last_practiced, total_minutes, progress_pct, learning_resources, evidence_link, next_goal, confidence, notes, archived, rev, updated_at FROM skills WHERE archived = 0 ORDER BY skill_name ASC"
    };
    let mut stmt = conn.prepare(sql).map_err(db_err)?;
    let rows = stmt
        .query_map([], |r| {
            let subs_raw: String = r.get(3)?;
            Ok(SkillRecord {
                id: r.get(0)?,
                skill_name: r.get(1)?,
                category: r.get(2)?,
                sub_skills: serde_json::from_str(&subs_raw).unwrap_or_default(),
                current_level: r.get(4)?,
                target_level: r.get(5)?,
                priority: r.get(6)?,
                overall_status: r.get(7)?,
                last_practiced: r.get(8)?,
                total_minutes: r.get(9)?,
                progress_pct: r.get(10)?,
                learning_resources: r.get(11)?,
                evidence_link: r.get(12)?,
                next_goal: r.get(13)?,
                confidence: r.get(14)?,
                notes: r.get(15)?,
                archived: r.get::<_, i64>(16)? != 0,
                rev: r.get(17)?,
                updated_at: r.get(18)?,
            })
        })
        .map_err(db_err)?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn create_skill(conn: &Connection, input: SkillInput) -> AppResult<SkillRecord> {
    let name = validate_text("skill_name", &input.skill_name, 160, true)?;
    let evidence_link = validate_evidence_ref("evidence_link", &input.evidence_link)?;
    let notes = validate_safe_markdown("notes", &input.notes, 16_000)?;
    let id = Uuid::now_v7().to_string();
    let now = now_iso_utc();
    let subs_json = serde_json::to_string(&input.sub_skills).unwrap_or_else(|_| "[]".into());

    conn.execute(
        "INSERT INTO skills
         (id, skill_name, category, sub_skills_json, current_level, target_level, priority, overall_status, progress_pct, learning_resources, evidence_link, next_goal, confidence, notes, archived, rev, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 0, 1, ?15)",
        params![
            id,
            name,
            if input.category.trim().is_empty() { "General" } else { input.category.trim() },
            subs_json,
            input.current_level.clamp(1, 5),
            input.target_level.clamp(1, 5),
            if input.priority.trim().is_empty() { "Medium" } else { input.priority.trim() },
            if input.overall_status.trim().is_empty() { "Active" } else { input.overall_status.trim() },
            input.progress_pct.clamp(0, 100),
            input.learning_resources,
            evidence_link,
            input.next_goal,
            input.confidence.clamp(1, 5),
            notes,
            now
        ],
    )
    .map_err(db_err)?;

    list_skills(conn, true)?
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| AppError::new(ErrorCode::InternalError, "Skill creation failed."))
}

pub fn update_skill(conn: &Connection, id: &str, input: SkillInput) -> AppResult<SkillRecord> {
    let name = validate_text("skill_name", &input.skill_name, 160, true)?;
    let evidence_link = validate_evidence_ref("evidence_link", &input.evidence_link)?;
    let notes = validate_safe_markdown("notes", &input.notes, 16_000)?;
    let now = now_iso_utc();
    let subs_json = serde_json::to_string(&input.sub_skills).unwrap_or_else(|_| "[]".into());

    let changed = conn
        .execute(
            "UPDATE skills SET
                skill_name = ?1, category = ?2, sub_skills_json = ?3, current_level = ?4,
                target_level = ?5, priority = ?6, overall_status = ?7, progress_pct = ?8,
                learning_resources = ?9, evidence_link = ?10, next_goal = ?11, confidence = ?12,
                notes = ?13, rev = rev + 1, updated_at = ?14
             WHERE id = ?15",
            params![
                name,
                if input.category.trim().is_empty() { "General" } else { input.category.trim() },
                subs_json,
                input.current_level.clamp(1, 5),
                input.target_level.clamp(1, 5),
                if input.priority.trim().is_empty() { "Medium" } else { input.priority.trim() },
                if input.overall_status.trim().is_empty() { "Active" } else { input.overall_status.trim() },
                input.progress_pct.clamp(0, 100),
                input.learning_resources,
                evidence_link,
                input.next_goal,
                input.confidence.clamp(1, 5),
                notes,
                now,
                id
            ],
        )
        .map_err(db_err)?;
    if changed == 0 {
        return Err(AppError::new(ErrorCode::NotFound, "Skill not found."));
    }
    list_skills(conn, true)?
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "Skill not found."))
}

pub fn set_skill_archived(conn: &Connection, id: &str, archived: bool) -> AppResult<()> {
    let now = now_iso_utc();
    conn.execute(
        "UPDATE skills SET archived = ?1, rev = rev + 1, updated_at = ?2 WHERE id = ?3",
        params![if archived { 1 } else { 0 }, now, id],
    )
    .map_err(db_err)?;
    Ok(())
}

pub fn delete_skill(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn
        .execute("DELETE FROM skills WHERE id = ?1", params![id])
        .map_err(db_err)?;
    if changed == 0 {
        return Err(AppError::new(ErrorCode::NotFound, "Skill not found."));
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LearningRecord {
    pub id: String,
    pub skill_id: String,
    pub task_id: Option<String>,
    pub activity_focus: String,
    pub activity_type: String,
    pub resource_type: String,
    pub learning_mode: String,
    pub start_date: String,
    pub end_date: String,
    pub minutes_spent: i64,
    pub what_worked_on: String,
    pub what_learned: String,
    pub practice_project: String,
    pub evidence_link: String,
    pub outcome: String,
    pub next_action: String,
    pub notes: String,
    pub rev: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LearningInput {
    pub skill_id: String,
    #[serde(default)]
    pub task_id: Option<String>,
    pub activity_focus: String,
    #[serde(default)]
    pub activity_type: String,
    #[serde(default)]
    pub resource_type: String,
    #[serde(default)]
    pub learning_mode: String,
    #[serde(default)]
    pub start_date: String,
    #[serde(default)]
    pub end_date: String,
    #[serde(default)]
    pub minutes_spent: i64,
    #[serde(default)]
    pub what_worked_on: String,
    #[serde(default)]
    pub what_learned: String,
    #[serde(default)]
    pub practice_project: String,
    #[serde(default)]
    pub evidence_link: String,
    #[serde(default)]
    pub outcome: String,
    #[serde(default)]
    pub next_action: String,
    #[serde(default)]
    pub notes: String,
}

pub fn list_learning(conn: &Connection, skill_id: Option<&str>) -> AppResult<Vec<LearningRecord>> {
    let sql = if skill_id.is_some() {
        "SELECT id, skill_id, task_id, activity_focus, activity_type, resource_type, learning_mode, start_date, end_date, minutes_spent, what_worked_on, what_learned, practice_project, evidence_link, outcome, next_action, notes, rev, updated_at FROM learning_history WHERE skill_id = ?1 ORDER BY end_date DESC, updated_at DESC"
    } else {
        "SELECT id, skill_id, task_id, activity_focus, activity_type, resource_type, learning_mode, start_date, end_date, minutes_spent, what_worked_on, what_learned, practice_project, evidence_link, outcome, next_action, notes, rev, updated_at FROM learning_history ORDER BY end_date DESC, updated_at DESC"
    };
    let mut stmt = conn.prepare(sql).map_err(db_err)?;
    let map_row = |r: &rusqlite::Row<'_>| {
        Ok(LearningRecord {
            id: r.get(0)?,
            skill_id: r.get(1)?,
            task_id: r.get(2)?,
            activity_focus: r.get(3)?,
            activity_type: r.get(4)?,
            resource_type: r.get(5)?,
            learning_mode: r.get(6)?,
            start_date: r.get(7)?,
            end_date: r.get(8)?,
            minutes_spent: r.get(9)?,
            what_worked_on: r.get(10)?,
            what_learned: r.get(11)?,
            practice_project: r.get(12)?,
            evidence_link: r.get(13)?,
            outcome: r.get(14)?,
            next_action: r.get(15)?,
            notes: r.get(16)?,
            rev: r.get(17)?,
            updated_at: r.get(18)?,
        })
    };
    let out: Vec<LearningRecord> = if let Some(sid) = skill_id {
        stmt.query_map(params![sid], map_row)
            .map_err(db_err)?
            .filter_map(Result::ok)
            .collect()
    } else {
        stmt.query_map([], map_row)
            .map_err(db_err)?
            .filter_map(Result::ok)
            .collect()
    };
    Ok(out)
}

pub fn recalc_skill_totals(conn: &Connection, skill_id: &str) -> AppResult<()> {
    let (total_mins, last_date): (i64, Option<String>) = conn
        .query_row(
            "SELECT COALESCE(SUM(minutes_spent), 0), MAX(end_date) FROM learning_history WHERE skill_id = ?1",
            params![skill_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(db_err)?;
    let now = now_iso_utc();
    conn.execute(
        "UPDATE skills SET total_minutes = ?1, last_practiced = ?2, updated_at = ?3 WHERE id = ?4",
        params![total_mins, last_date, now, skill_id],
    )
    .map_err(db_err)?;
    Ok(())
}

pub fn create_learning(conn: &Connection, input: LearningInput) -> AppResult<LearningRecord> {
    let focus = validate_text("activity_focus", &input.activity_focus, 200, true)?;
    let evidence_link = validate_evidence_ref("evidence_link", &input.evidence_link)?;
    let notes = validate_safe_markdown("notes", &input.notes, 16_000)?;
    let start = if input.start_date.trim().is_empty() {
        today_civil_date()
    } else {
        input.start_date.trim().to_string()
    };
    let end = if input.end_date.trim().is_empty() {
        start.clone()
    } else {
        input.end_date.trim().to_string()
    };

    let id = Uuid::now_v7().to_string();
    let now = now_iso_utc();
    conn.execute(
        "INSERT INTO learning_history
         (id, skill_id, task_id, activity_focus, activity_type, resource_type, learning_mode, start_date, end_date, minutes_spent, what_worked_on, what_learned, practice_project, evidence_link, outcome, next_action, notes, rev, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 1, ?18)",
        params![
            id,
            input.skill_id,
            input.task_id.filter(|s| !s.is_empty()),
            focus,
            if input.activity_type.trim().is_empty() { "Hands-On" } else { input.activity_type.trim() },
            if input.resource_type.trim().is_empty() { "Docs" } else { input.resource_type.trim() },
            if input.learning_mode.trim().is_empty() { "Solo" } else { input.learning_mode.trim() },
            start,
            end,
            input.minutes_spent.max(0),
            input.what_worked_on,
            input.what_learned,
            input.practice_project,
            evidence_link,
            input.outcome,
            input.next_action,
            notes,
            now
        ],
    )
    .map_err(db_err)?;

    recalc_skill_totals(conn, &input.skill_id)?;
    list_learning(conn, Some(&input.skill_id))?
        .into_iter()
        .find(|l| l.id == id)
        .ok_or_else(|| AppError::new(ErrorCode::InternalError, "Learning record creation failed."))
}

pub fn update_learning(conn: &Connection, id: &str, input: LearningInput) -> AppResult<LearningRecord> {
    let focus = validate_text("activity_focus", &input.activity_focus, 200, true)?;
    let evidence_link = validate_evidence_ref("evidence_link", &input.evidence_link)?;
    let notes = validate_safe_markdown("notes", &input.notes, 16_000)?;
    let old_skill: String = conn
        .query_row("SELECT skill_id FROM learning_history WHERE id = ?1", params![id], |r| r.get(0))
        .map_err(|_| AppError::new(ErrorCode::NotFound, "Learning record not found."))?;
    let now = now_iso_utc();
    conn.execute(
        "UPDATE learning_history SET
            skill_id = ?1, task_id = ?2, activity_focus = ?3, activity_type = ?4,
            resource_type = ?5, learning_mode = ?6, start_date = ?7, end_date = ?8,
            minutes_spent = ?9, what_worked_on = ?10, what_learned = ?11, practice_project = ?12,
            evidence_link = ?13, outcome = ?14, next_action = ?15, notes = ?16, rev = rev + 1, updated_at = ?17
         WHERE id = ?18",
        params![
            input.skill_id,
            input.task_id.filter(|s| !s.is_empty()),
            focus,
            input.activity_type,
            input.resource_type,
            input.learning_mode,
            input.start_date,
            input.end_date,
            input.minutes_spent.max(0),
            input.what_worked_on,
            input.what_learned,
            input.practice_project,
            evidence_link,
            input.outcome,
            input.next_action,
            notes,
            now,
            id
        ],
    )
    .map_err(db_err)?;

    recalc_skill_totals(conn, &old_skill)?;
    if old_skill != input.skill_id {
        recalc_skill_totals(conn, &input.skill_id)?;
    }
    list_learning(conn, None)?
        .into_iter()
        .find(|l| l.id == id)
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "Learning record not found."))
}

pub fn delete_learning(conn: &Connection, id: &str) -> AppResult<()> {
    let old_skill: String = conn
        .query_row("SELECT skill_id FROM learning_history WHERE id = ?1", params![id], |r| r.get(0))
        .map_err(|_| AppError::new(ErrorCode::NotFound, "Learning record not found."))?;
    conn.execute("DELETE FROM learning_history WHERE id = ?1", params![id])
        .map_err(db_err)?;
    recalc_skill_totals(conn, &old_skill)?;
    Ok(())
}

// =========================================================================
// Upgraded Reflective Diary
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiaryEntry {
    pub id: String,
    pub entry_date: String,
    pub headline: String,
    pub mood: String,
    pub daily_intention: String,
    pub narrative: String,
    pub events_text: String,
    pub key_takeaways: String,
    pub gratitude: String,
    pub tomorrow_letter: String,
    pub archived: bool,
    pub rev: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiaryUpsertInput {
    pub entry_date: String,
    #[serde(default)]
    pub headline: String,
    #[serde(default)]
    pub mood: String,
    #[serde(default)]
    pub daily_intention: String,
    #[serde(default)]
    pub narrative: String,
    #[serde(default)]
    pub events_text: String,
    #[serde(default)]
    pub key_takeaways: String,
    #[serde(default)]
    pub gratitude: String,
    #[serde(default)]
    pub tomorrow_letter: String,
}

pub fn upsert_diary(conn: &Connection, input: DiaryUpsertInput) -> AppResult<DiaryEntry> {
    let date = input.entry_date.trim().to_string();
    let _ = date.parse::<Date>().map_err(|_| {
        AppError::new(ErrorCode::ValidationFailed, "Diary date must be YYYY-MM-DD.")
    })?;
    let headline = validate_text("headline", &input.headline, 200, false)?;
    let narrative = validate_safe_markdown("narrative", &input.narrative, 32_000)?;
    let now = now_iso_utc();
    let id = Uuid::now_v7().to_string();

    conn.execute(
        "INSERT INTO diary_entries
         (id, entry_date, headline, mood, daily_intention, narrative, events_text, key_takeaways, gratitude, tomorrow_letter, archived, rev, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, 1, ?11)
         ON CONFLICT(entry_date) DO UPDATE SET
            headline = excluded.headline,
            mood = excluded.mood,
            daily_intention = excluded.daily_intention,
            narrative = excluded.narrative,
            events_text = excluded.events_text,
            key_takeaways = excluded.key_takeaways,
            gratitude = excluded.gratitude,
            tomorrow_letter = excluded.tomorrow_letter,
            archived = 0,
            rev = diary_entries.rev + 1,
            updated_at = excluded.updated_at",
        params![
            id,
            date,
            headline,
            if input.mood.trim().is_empty() { "Calm" } else { input.mood.trim() },
            input.daily_intention,
            narrative,
            input.events_text,
            input.key_takeaways,
            input.gratitude,
            input.tomorrow_letter,
            now
        ],
    )
    .map_err(db_err)?;

    get_diary_by_date(conn, &date)?
        .ok_or_else(|| AppError::new(ErrorCode::InternalError, "Saved diary entry missing."))
}

pub fn get_diary_by_date(conn: &Connection, date: &str) -> AppResult<Option<DiaryEntry>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, entry_date, headline, mood, daily_intention, narrative, events_text, key_takeaways, gratitude, tomorrow_letter, archived, rev, updated_at
             FROM diary_entries WHERE entry_date = ?1 AND archived = 0",
        )
        .map_err(db_err)?;
    let mut rows = stmt.query(params![date]).map_err(db_err)?;
    if let Some(r) = rows.next().map_err(db_err)? {
        Ok(Some(DiaryEntry {
            id: r.get(0).map_err(db_err)?,
            entry_date: r.get(1).map_err(db_err)?,
            headline: r.get(2).map_err(db_err)?,
            mood: r.get(3).map_err(db_err)?,
            daily_intention: r.get(4).map_err(db_err)?,
            narrative: r.get(5).map_err(db_err)?,
            events_text: r.get(6).map_err(db_err)?,
            key_takeaways: r.get(7).map_err(db_err)?,
            gratitude: r.get(8).map_err(db_err)?,
            tomorrow_letter: r.get(9).map_err(db_err)?,
            archived: r.get::<_, i64>(10).map_err(db_err)? != 0,
            rev: r.get(11).map_err(db_err)?,
            updated_at: r.get(12).map_err(db_err)?,
        }))
    } else {
        Ok(None)
    }
}

pub fn list_diary(conn: &Connection, query: Option<&str>) -> AppResult<Vec<DiaryEntry>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, entry_date, headline, mood, daily_intention, narrative, events_text, key_takeaways, gratitude, tomorrow_letter, archived, rev, updated_at
             FROM diary_entries WHERE archived = 0 ORDER BY entry_date DESC",
        )
        .map_err(db_err)?;
    let all: Vec<DiaryEntry> = stmt
        .query_map([], |r| {
            Ok(DiaryEntry {
                id: r.get(0)?,
                entry_date: r.get(1)?,
                headline: r.get(2)?,
                mood: r.get(3)?,
                daily_intention: r.get(4)?,
                narrative: r.get(5)?,
                events_text: r.get(6)?,
                key_takeaways: r.get(7)?,
                gratitude: r.get(8)?,
                tomorrow_letter: r.get(9)?,
                archived: r.get::<_, i64>(10)? != 0,
                rev: r.get(11)?,
                updated_at: r.get(12)?,
            })
        })
        .map_err(db_err)?
        .filter_map(Result::ok)
        .collect();

    if let Some(q) = query.map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty()) {
        Ok(all
            .into_iter()
            .filter(|e| {
                e.headline.to_ascii_lowercase().contains(&q)
                    || e.narrative.to_ascii_lowercase().contains(&q)
                    || e.gratitude.to_ascii_lowercase().contains(&q)
                    || e.key_takeaways.to_ascii_lowercase().contains(&q)
                    || e.mood.to_ascii_lowercase().contains(&q)
            })
            .collect())
    } else {
        Ok(all)
    }
}

// =========================================================================
// Calendar Events & Planners
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub event_date: String,
    pub start_time: String,
    pub end_time: String,
    pub category: String,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DropdownOption {
    pub id: String,
    pub category: String,
    pub value: String,
    pub label: String,
    pub color_token: String,
    pub sort_order: i64,
    pub is_active: bool,
    pub is_disabled: bool,
    pub is_preset: bool,
    pub usage_count: i64,
}

pub fn list_events(conn: &Connection) -> AppResult<Vec<CalendarEvent>> {
    let mut stmt = conn
        .prepare("SELECT id, title, event_date, start_time, end_time, category, notes FROM calendar_events ORDER BY event_date ASC, start_time ASC")
        .map_err(db_err)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(CalendarEvent {
                id: r.get(0)?,
                title: r.get(1)?,
                event_date: r.get(2)?,
                start_time: r.get(3)?,
                end_time: r.get(4)?,
                category: r.get(5)?,
                notes: r.get(6)?,
            })
        })
        .map_err(db_err)?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

pub fn list_dropdown_options(conn: &Connection, category: Option<&str>) -> AppResult<Vec<DropdownOption>> {
    let sql = if category.is_some() {
        "SELECT id, category, value, label, color_token, sort_order, is_active, is_preset FROM dropdown_options WHERE category = ?1 ORDER BY sort_order ASC, label ASC"
    } else {
        "SELECT id, category, value, label, color_token, sort_order, is_active, is_preset FROM dropdown_options ORDER BY category ASC, sort_order ASC, label ASC"
    };
    let mut stmt = conn.prepare(sql).map_err(db_err)?;
    let map_row = |r: &rusqlite::Row<'_>| {
        let active = r.get::<_, i64>(6)? != 0;
        Ok(DropdownOption {
            id: r.get(0)?,
            category: r.get(1)?,
            value: r.get(2)?,
            label: r.get(3)?,
            color_token: r.get(4)?,
            sort_order: r.get(5)?,
            is_active: active,
            is_disabled: !active,
            is_preset: r.get::<_, i64>(7)? != 0,
            usage_count: 0,
        })
    };
    let mut opts: Vec<DropdownOption> = if let Some(cat) = category {
        stmt.query_map(params![cat], map_row)
            .map_err(db_err)?
            .filter_map(Result::ok)
            .collect()
    } else {
        stmt.query_map([], map_row)
            .map_err(db_err)?
            .filter_map(Result::ok)
            .collect()
    };

    for opt in &mut opts {
        opt.usage_count = count_dropdown_usage(conn, &opt.category, &opt.value);
    }
    Ok(opts)
}

fn dropdown_usage_targets(category: &str) -> &'static [(&'static str, &'static str)] {
    match category {
        "area" => &[("tasks", "area")],
        "task_type" => &[("tasks", "task_type")],
        "priority" => &[("tasks", "priority"), ("skills", "priority")],
        "status" => &[("tasks", "status")],
        "energy_level" => &[("tasks", "energy_level")],
        "preferred_time" => &[("tasks", "preferred_time")],
        "skill_category" => &[("skills", "category")],
        "skill_status" => &[("skills", "overall_status")],
        "mood" => &[("diary_entries", "mood")],
        "learning_activity_type" => &[("learning_history", "activity_type")],
        "resource_type" => &[("learning_history", "resource_type")],
        "learning_mode" => &[("learning_history", "learning_mode")],
        "event_category" => &[("calendar_events", "category")],
        _ => &[],
    }
}

pub fn count_dropdown_usage(conn: &Connection, category: &str, value: &str) -> i64 {
    let mut total = 0i64;
    for &(table, col) in dropdown_usage_targets(category) {
        let sql = format!("SELECT COUNT(*) FROM {table} WHERE {col} = ?1");
        total += conn.query_row(&sql, params![value], |r| r.get::<_, i64>(0)).unwrap_or(0);
    }
    total
}

pub fn add_dropdown_option(
    conn: &Connection,
    category: &str,
    raw_value: &str,
    raw_label: &str,
    color_token: &str,
) -> AppResult<DropdownOption> {
    let cat = validate_text("category", category, 64, true)?;
    let val = validate_text("value", raw_value, 80, true)?;
    let label = validate_text("label", if raw_label.trim().is_empty() { &val } else { raw_label }, 100, true)?;
    let color = validate_dropdown_color(color_token);

    // Friendly case-insensitive uniqueness check BEFORE insert so UNIQUE errors never leak raw DB errors.
    let existing: Option<(String, String, i64, i64)> = conn
        .query_row(
            "SELECT value, label, is_active, is_preset FROM dropdown_options
             WHERE category = ?1 AND (LOWER(value) = LOWER(?2) OR LOWER(label) = LOWER(?3))
             LIMIT 1",
            params![cat, val, label],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .ok();
    if let Some((_ex_val, ex_label, ex_active, ex_preset)) = existing {
        let kind = if ex_preset != 0 { "default preset" } else { "custom" };
        let state_hint = if ex_active == 0 {
            " It is currently disabled — re-enable it from the list instead of adding a duplicate."
        } else {
            " Choose a different name or edit the existing option."
        };
        return Err(AppError::new(
            ErrorCode::Conflict,
            format!("Option '{ex_label}' already exists in '{cat}' ({kind} option).{state_hint}"),
        ));
    }

    let id = Uuid::now_v7().to_string();
    let sort_order: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM dropdown_options WHERE category = ?1",
            params![cat],
            |r| r.get(0),
        )
        .unwrap_or(1);

    conn.execute(
        "INSERT INTO dropdown_options (id, category, value, label, color_token, sort_order, is_active, is_preset)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 0)",
        params![id, cat, val, label, color, sort_order],
    )
    .map_err(|e| match e {
        rusqlite::Error::SqliteFailure(err, _) if err.code == rusqlite::ErrorCode::ConstraintViolation => {
            AppError::new(
                ErrorCode::Conflict,
                format!("Option '{label}' already exists in category '{cat}'."),
            )
        }
        other => db_err(other),
    })?;

    Ok(DropdownOption {
        id,
        category: cat,
        value: val,
        label,
        color_token: color.to_string(),
        sort_order,
        is_active: true,
        is_disabled: false,
        is_preset: false,
        usage_count: 0,
    })
}

fn validate_dropdown_color(token: &str) -> &'static str {
    match token.trim() {
        "accent" => "accent",
        "success" => "success",
        "warning" => "warning",
        "danger" => "danger",
        "muted" => "muted",
        "chart-1" => "chart-1",
        "chart-2" => "chart-2",
        "chart-3" => "chart-3",
        "chart-4" => "chart-4",
        "chart-5" => "chart-5",
        _ => "accent",
    }
}

pub fn rename_dropdown_option(
    conn: &Connection,
    id: &str,
    raw_label: &str,
    color_token: Option<&str>,
) -> AppResult<DropdownOption> {
    let label = validate_text("label", raw_label, 100, true)?;
    let (category, value, curr_color, sort_order, is_active, is_preset): (
        String,
        String,
        String,
        i64,
        i64,
        i64,
    ) = conn
        .query_row(
            "SELECT category, value, color_token, sort_order, is_active, is_preset FROM dropdown_options WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .map_err(|_| AppError::new(ErrorCode::NotFound, "Dropdown option not found."))?;

    let dup: Option<String> = conn
        .query_row(
            "SELECT label FROM dropdown_options WHERE category = ?1 AND id != ?2 AND LOWER(label) = LOWER(?3) LIMIT 1",
            params![category, id, label],
            |r| r.get(0),
        )
        .ok();
    if let Some(ex) = dup {
        return Err(AppError::new(
            ErrorCode::Conflict,
            format!("Another option in '{category}' already uses the label '{ex}'."),
        ));
    }

    let next_color = color_token
        .filter(|c| !c.trim().is_empty())
        .map(validate_dropdown_color)
        .unwrap_or_else(|| validate_dropdown_color(&curr_color));

    conn.execute(
        "UPDATE dropdown_options SET label = ?1, color_token = ?2 WHERE id = ?3",
        params![label, next_color, id],
    )
    .map_err(db_err)?;

    let usage_count = count_dropdown_usage(conn, &category, &value);
    Ok(DropdownOption {
        id: id.to_string(),
        category,
        value,
        label,
        color_token: next_color.to_string(),
        sort_order,
        is_active: is_active != 0,
        is_disabled: is_active == 0,
        is_preset: is_preset != 0,
        usage_count,
    })
}

pub fn delete_custom_dropdown_option(
    conn: &mut Connection,
    id: &str,
    reassign_to: Option<&str>,
) -> AppResult<i64> {
    let (category, value, is_preset): (String, String, i64) = conn
        .query_row(
            "SELECT category, value, is_preset FROM dropdown_options WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|_| AppError::new(ErrorCode::NotFound, "Dropdown option not found."))?;

    if is_preset != 0 {
        return Err(AppError::new(
            ErrorCode::ForbiddenOperation,
            "Default preset options cannot be permanently deleted. You can rename, restyle, or disable them instead.",
        ));
    }

    let usage = count_dropdown_usage(conn, &category, &value);
    let target = reassign_to.map(str::trim).filter(|s| !s.is_empty());

    if usage > 0 && target.is_none() {
        return Err(AppError::new(
            ErrorCode::Conflict,
            format!(
                "This custom option is used by {usage} record(s). Choose a replacement option to reassign them before deleting."
            ),
        ));
    }

    let tx = conn.transaction().map_err(db_err)?;
    let mut reassigned = 0i64;
    if let Some(to_val) = target {
        if to_val == value {
            return Err(AppError::new(
                ErrorCode::ValidationFailed,
                "Choose a different replacement option before deleting.",
            ));
        }
        let exists: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM dropdown_options WHERE category = ?1 AND value = ?2 AND id != ?3",
                params![category, to_val, id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if exists == 0 {
            return Err(AppError::new(
                ErrorCode::NotFound,
                "Selected replacement option does not exist in this category.",
            ));
        }
        for &(table, col) in dropdown_usage_targets(&category) {
            let sql = format!("UPDATE {table} SET {col} = ?1 WHERE {col} = ?2");
            reassigned += tx.execute(&sql, params![to_val, value]).map_err(db_err)? as i64;
        }
    }

    tx.execute(
        "DELETE FROM dropdown_options WHERE id = ?1 AND is_preset = 0",
        params![id],
    )
    .map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(reassigned)
}

pub fn merge_dropdown_option(conn: &mut Connection, category: &str, from_value: &str, to_value: &str) -> AppResult<i64> {
    if from_value == to_value {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "Choose a different target option to merge into.",
        ));
    }
    let tx = conn.transaction().map_err(db_err)?;
    let mut reassigned = 0i64;
    for &(table, col) in dropdown_usage_targets(category) {
        let sql = format!("UPDATE {table} SET {col} = ?1 WHERE {col} = ?2");
        reassigned += tx.execute(&sql, params![to_value, from_value]).map_err(db_err)? as i64;
    }
    tx.execute(
        "UPDATE dropdown_options SET is_active = 0 WHERE category = ?1 AND value = ?2",
        params![category, from_value],
    )
    .map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(reassigned)
}

pub fn get_settings_map(conn: &Connection) -> AppResult<BTreeMap<String, serde_json::Value>> {
    let mut stmt = conn
        .prepare("SELECT key, value_json FROM settings")
        .map_err(db_err)?;
    let mut map = BTreeMap::new();
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(db_err)?;
    for (k, raw) in rows.filter_map(Result::ok) {
        let v = serde_json::from_str(&raw).unwrap_or(serde_json::Value::String(raw));
        map.insert(k, v);
    }
    Ok(map)
}
