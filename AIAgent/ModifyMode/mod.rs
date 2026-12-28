use crate::permissions::{
    assert_no_forbidden_fields, compute_proposal_digest, scan_for_prompt_injection,
    PROPOSAL_TTL_SECONDS,
};
use daily_check_database::undo::{apply_undo_snapshot, capture_row, save_undo_snapshot};
use daily_check_database::{db_err, now_iso_utc};
use daily_check_error::{AppError, AppResult, ErrorCode};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum ModifyAction {
    CreateTask {
        task_name: String,
        #[serde(default)]
        priority: String,
        #[serde(default)]
        due_date: Option<String>,
        #[serde(default)]
        area: String,
        #[serde(default)]
        skill_id: Option<String>,
        #[serde(default)]
        notes: String,
    },
    UpdateTask {
        id: String,
        expected_rev: i64,
        #[serde(default)]
        task_name: Option<String>,
        #[serde(default)]
        status: Option<String>,
        #[serde(default)]
        priority: Option<String>,
        #[serde(default)]
        due_date: Option<String>,
        #[serde(default)]
        progress_pct: Option<i64>,
        #[serde(default)]
        notes: Option<String>,
    },
    ArchiveTask {
        id: String,
        expected_rev: i64,
    },
    CreateSkill {
        skill_name: String,
        #[serde(default)]
        category: String,
        #[serde(default)]
        next_goal: String,
    },
    UpdateSkill {
        id: String,
        expected_rev: i64,
        #[serde(default)]
        next_goal: Option<String>,
        #[serde(default)]
        overall_status: Option<String>,
        #[serde(default)]
        notes: Option<String>,
    },
    ArchiveSkill {
        id: String,
        expected_rev: i64,
    },
    CreateDiaryEntry {
        entry_date: String,
        headline: String,
        #[serde(default)]
        mood: String,
        #[serde(default)]
        narrative: String,
    },
    UpdateDiarySection {
        id: String,
        expected_rev: i64,
        section: String,
        content: String,
    },
    ArchiveDiaryEntry {
        id: String,
        expected_rev: i64,
    },
    UpdateWeeklyPlan {
        week_start_date: String,
        main_focus: String,
        #[serde(default)]
        notes: String,
    },
    UpdateMonthlyPlan {
        month_key: String,
        main_focus: String,
        #[serde(default)]
        notes: String,
    },
    CreateRoadmap {
        title: String,
        #[serde(default)]
        description: String,
    },
    UpdateRoadmapNodeMapping {
        roadmap_id: String,
        expected_rev: i64,
        node_id: String,
        skill_id: Option<String>,
    },
    ArchiveRoadmap {
        id: String,
        expected_rev: i64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffCard {
    pub entity: String,
    pub target_id: String,
    pub operation: String,
    pub before: Value,
    pub after: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredProposal {
    pub id: String,
    pub provider: String,
    pub model: String,
    pub summary: String,
    pub diff_cards: Vec<DiffCard>,
    pub digest_sha256: String,
    pub status: String,
    pub undo_snapshot_id: Option<String>,
    pub created_at: String,
    pub expires_at: String,
    pub resolved_at: Option<String>,
}

pub fn create_proposal(
    conn: &Connection,
    provider: &str,
    model: &str,
    summary: &str,
    actions: &[ModifyAction],
) -> AppResult<StoredProposal> {
    if actions.is_empty() {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "AI proposal must include at least one action.",
        ));
    }
    let actions_value = serde_json::to_value(actions).map_err(|e| {
        AppError::new(ErrorCode::InternalError, "Failed to serialize proposal.")
            .with_internal(e.to_string())
    })?;
    assert_no_forbidden_fields(&actions_value)?;
    let actions_json = serde_json::to_string(&actions_value).unwrap();
    scan_for_prompt_injection(&actions_json)?;

    let diff_cards = build_diff_cards(conn, actions)?;
    let diff_cards_json = serde_json::to_string(&diff_cards).unwrap();
    let digest_sha256 = compute_proposal_digest(&actions_json);
    let now_ts = jiff::Timestamp::now();
    let created_at = now_ts.to_string();
    let expires_at = now_ts
        .checked_add(jiff::Span::new().seconds(PROPOSAL_TTL_SECONDS))
        .unwrap_or(now_ts)
        .to_string();
    let id = Uuid::now_v7().to_string();

    conn.execute(
        "INSERT INTO ai_proposals
         (id, provider, model, summary, actions_json, diff_cards_json, digest_sha256, status, created_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8, ?9)",
        params![id, provider, model, summary, actions_json, diff_cards_json, digest_sha256, created_at, expires_at],
    )
    .map_err(db_err)?;

    Ok(StoredProposal {
        id,
        provider: provider.to_string(),
        model: model.to_string(),
        summary: summary.to_string(),
        diff_cards,
        digest_sha256,
        status: "pending".to_string(),
        undo_snapshot_id: None,
        created_at,
        expires_at,
        resolved_at: None,
    })
}

fn build_diff_cards(conn: &Connection, actions: &[ModifyAction]) -> AppResult<Vec<DiffCard>> {
    let mut cards = Vec::new();
    for a in actions {
        match a {
            ModifyAction::CreateTask { task_name, priority, due_date, area, .. } => {
                cards.push(DiffCard {
                    entity: "task".into(),
                    target_id: "(new)".into(),
                    operation: "create".into(),
                    before: Value::Null,
                    after: json!({ "task_name": task_name, "priority": priority, "due_date": due_date, "area": area }),
                });
            }
            ModifyAction::UpdateTask { id, task_name, status, priority, due_date, progress_pct, notes, .. } => {
                let before = capture_row(conn, "tasks", id)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "task".into(),
                    target_id: id.clone(),
                    operation: "update".into(),
                    before,
                    after: json!({ "task_name": task_name, "status": status, "priority": priority, "due_date": due_date, "progress_pct": progress_pct, "notes": notes }),
                });
            }
            ModifyAction::ArchiveTask { id, .. } => {
                let before = capture_row(conn, "tasks", id)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "task".into(),
                    target_id: id.clone(),
                    operation: "archive".into(),
                    before,
                    after: json!({ "archived": 1 }),
                });
            }
            ModifyAction::CreateSkill { skill_name, category, next_goal } => {
                cards.push(DiffCard {
                    entity: "skill".into(),
                    target_id: "(new)".into(),
                    operation: "create".into(),
                    before: Value::Null,
                    after: json!({ "skill_name": skill_name, "category": category, "next_goal": next_goal }),
                });
            }
            ModifyAction::UpdateSkill { id, next_goal, overall_status, notes, .. } => {
                let before = capture_row(conn, "skills", id)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "skill".into(),
                    target_id: id.clone(),
                    operation: "update".into(),
                    before,
                    after: json!({ "next_goal": next_goal, "overall_status": overall_status, "notes": notes }),
                });
            }
            ModifyAction::ArchiveSkill { id, .. } => {
                let before = capture_row(conn, "skills", id)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "skill".into(),
                    target_id: id.clone(),
                    operation: "archive".into(),
                    before,
                    after: json!({ "archived": 1 }),
                });
            }
            ModifyAction::CreateDiaryEntry { entry_date, headline, mood, narrative } => {
                cards.push(DiffCard {
                    entity: "diary".into(),
                    target_id: entry_date.clone(),
                    operation: "create".into(),
                    before: Value::Null,
                    after: json!({ "entry_date": entry_date, "headline": headline, "mood": mood, "narrative": narrative }),
                });
            }
            ModifyAction::UpdateDiarySection { id, section, content, .. } => {
                let before = capture_row(conn, "diary_entries", id)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "diary".into(),
                    target_id: id.clone(),
                    operation: "update_section".into(),
                    before,
                    after: json!({ section: content }),
                });
            }
            ModifyAction::ArchiveDiaryEntry { id, .. } => {
                let before = capture_row(conn, "diary_entries", id)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "diary".into(),
                    target_id: id.clone(),
                    operation: "archive".into(),
                    before,
                    after: json!({ "archived": 1 }),
                });
            }
            ModifyAction::UpdateWeeklyPlan { week_start_date, main_focus, notes } => {
                let before = capture_row(conn, "weekly_plans", week_start_date)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "weekly_plan".into(),
                    target_id: week_start_date.clone(),
                    operation: "upsert".into(),
                    before,
                    after: json!({ "main_focus": main_focus, "notes": notes }),
                });
            }
            ModifyAction::UpdateMonthlyPlan { month_key, main_focus, notes } => {
                let before = capture_row(conn, "monthly_plans", month_key)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "monthly_plan".into(),
                    target_id: month_key.clone(),
                    operation: "upsert".into(),
                    before,
                    after: json!({ "main_focus": main_focus, "notes": notes }),
                });
            }
            ModifyAction::CreateRoadmap { title, description } => {
                cards.push(DiffCard {
                    entity: "roadmap".into(),
                    target_id: "(new)".into(),
                    operation: "create".into(),
                    before: Value::Null,
                    after: json!({ "title": title, "description": description }),
                });
            }
            ModifyAction::UpdateRoadmapNodeMapping { roadmap_id, node_id, skill_id, .. } => {
                let before = capture_row(conn, "roadmaps", roadmap_id)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "roadmap".into(),
                    target_id: roadmap_id.clone(),
                    operation: "map_node".into(),
                    before,
                    after: json!({ "node_id": node_id, "skill_id": skill_id }),
                });
            }
            ModifyAction::ArchiveRoadmap { id, .. } => {
                let before = capture_row(conn, "roadmaps", id)?.previous_row.map(Value::Object).unwrap_or(Value::Null);
                cards.push(DiffCard {
                    entity: "roadmap".into(),
                    target_id: id.clone(),
                    operation: "archive".into(),
                    before,
                    after: json!({ "archived": 1 }),
                });
            }
        }
    }
    Ok(cards)
}

fn check_rev(conn: &Connection, table: &str, id: &str, expected_rev: i64) -> AppResult<()> {
    let sql = format!("SELECT rev FROM {table} WHERE id = ?1");
    let current_rev: i64 = conn
        .query_row(&sql, params![id], |r| r.get(0))
        .map_err(|_| AppError::new(ErrorCode::NotFound, format!("Target record '{id}' not found.")))?;
    if current_rev != expected_rev {
        return Err(AppError::new(
            ErrorCode::RevisionConflict,
            format!("Record '{id}' changed (expected rev {expected_rev}, found {current_rev}). Regenerate proposal."),
        ));
    }
    Ok(())
}

/// Explicitly approves a pending proposal after verifying SHA-256 digest, 10-min TTL,
/// and expectedRev concurrency guards, capturing a deterministic write-set Undo snapshot.
pub fn approve_proposal(
    conn: &mut Connection,
    proposal_id: &str,
    approved_digest_sha256: &str,
) -> AppResult<String> {
    let (summary, actions_json, stored_digest, status, expires_at): (String, String, String, String, String) = conn
        .query_row(
            "SELECT summary, actions_json, digest_sha256, status, expires_at FROM ai_proposals WHERE id = ?1",
            params![proposal_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| AppError::new(ErrorCode::NotFound, "AI proposal not found."))?;

    if status != "pending" {
        return Err(AppError::new(
            ErrorCode::Conflict,
            format!("Proposal is already '{status}'."),
        ));
    }

    let recomputed = compute_proposal_digest(&actions_json);
    if recomputed != stored_digest || approved_digest_sha256.trim() != stored_digest {
        return Err(AppError::new(
            ErrorCode::ProposalDigestMismatch,
            "Proposal approval digest does not match.",
        ));
    }

    let now_ts = jiff::Timestamp::now();
    if let Ok(exp_ts) = expires_at.parse::<jiff::Timestamp>() {
        if now_ts > exp_ts {
            return Err(AppError::new(
                ErrorCode::ProposalExpired,
                "Proposal has expired (10-minute approval window passed).",
            ));
        }
    }

    let actions: Vec<ModifyAction> = serde_json::from_str(&actions_json).map_err(|e| {
        AppError::new(ErrorCode::InternalError, "Stored proposal JSON is invalid.")
            .with_internal(e.to_string())
    })?;

    let now = now_iso_utc();
    let tx = conn.transaction().map_err(db_err)?;
    let mut snapshots = Vec::new();

    for action in &actions {
        match action {
            ModifyAction::CreateTask { task_name, priority, due_date, area, skill_id, notes } => {
                let id = Uuid::now_v7().to_string();
                snapshots.push(capture_row(&tx, "tasks", &id)?);
                tx.execute(
                    "INSERT INTO tasks (id, task_name, task_kind, skill_id, area, priority, status, due_date, notes, rev, updated_at)
                     VALUES (?1, ?2, 'independent_daily', ?3, ?4, ?5, 'Not Started', ?6, ?7, 1, ?8)",
                    params![
                        id,
                        task_name,
                        skill_id,
                        if area.is_empty() { "Work" } else { area },
                        if priority.is_empty() { "Medium" } else { priority },
                        due_date,
                        notes,
                        now
                    ],
                )
                .map_err(db_err)?;
            }
            ModifyAction::UpdateTask { id, expected_rev, task_name, status, priority, due_date, progress_pct, notes } => {
                check_rev(&tx, "tasks", id, *expected_rev)?;
                snapshots.push(capture_row(&tx, "tasks", id)?);
                tx.execute(
                    "UPDATE tasks SET
                        task_name = COALESCE(?1, task_name),
                        status = COALESCE(?2, status),
                        priority = COALESCE(?3, priority),
                        due_date = COALESCE(?4, due_date),
                        progress_pct = COALESCE(?5, progress_pct),
                        notes = COALESCE(?6, notes),
                        rev = rev + 1,
                        updated_at = ?7
                     WHERE id = ?8",
                    params![task_name, status, priority, due_date, progress_pct, notes, now, id],
                )
                .map_err(db_err)?;
            }
            ModifyAction::ArchiveTask { id, expected_rev } => {
                check_rev(&tx, "tasks", id, *expected_rev)?;
                snapshots.push(capture_row(&tx, "tasks", id)?);
                tx.execute("UPDATE tasks SET archived = 1, rev = rev + 1, updated_at = ?1 WHERE id = ?2", params![now, id])
                    .map_err(db_err)?;
            }
            ModifyAction::CreateSkill { skill_name, category, next_goal } => {
                let id = Uuid::now_v7().to_string();
                snapshots.push(capture_row(&tx, "skills", &id)?);
                tx.execute(
                    "INSERT INTO skills (id, skill_name, category, next_goal, rev, updated_at)
                     VALUES (?1, ?2, ?3, ?4, 1, ?5)",
                    params![id, skill_name, if category.is_empty() { "General" } else { category }, next_goal, now],
                )
                .map_err(db_err)?;
            }
            ModifyAction::UpdateSkill { id, expected_rev, next_goal, overall_status, notes } => {
                check_rev(&tx, "skills", id, *expected_rev)?;
                snapshots.push(capture_row(&tx, "skills", id)?);
                tx.execute(
                    "UPDATE skills SET
                        next_goal = COALESCE(?1, next_goal),
                        overall_status = COALESCE(?2, overall_status),
                        notes = COALESCE(?3, notes),
                        rev = rev + 1,
                        updated_at = ?4
                     WHERE id = ?5",
                    params![next_goal, overall_status, notes, now, id],
                )
                .map_err(db_err)?;
            }
            ModifyAction::ArchiveSkill { id, expected_rev } => {
                check_rev(&tx, "skills", id, *expected_rev)?;
                snapshots.push(capture_row(&tx, "skills", id)?);
                tx.execute("UPDATE skills SET archived = 1, rev = rev + 1, updated_at = ?1 WHERE id = ?2", params![now, id])
                    .map_err(db_err)?;
            }
            ModifyAction::CreateDiaryEntry { entry_date, headline, mood, narrative } => {
                let id = Uuid::now_v7().to_string();
                snapshots.push(capture_row(&tx, "diary_entries", &id)?);
                tx.execute(
                    "INSERT INTO diary_entries (id, entry_date, headline, mood, narrative, rev, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)",
                    params![id, entry_date, headline, if mood.is_empty() { "Calm" } else { mood }, narrative, now],
                )
                .map_err(db_err)?;
            }
            ModifyAction::UpdateDiarySection { id, expected_rev, section, content } => {
                let col = match section.as_str() {
                    "headline" | "mood" | "daily_intention" | "narrative" | "events_text"
                    | "key_takeaways" | "gratitude" | "tomorrow_letter" => section.as_str(),
                    _ => {
                        return Err(AppError::new(
                            ErrorCode::ForbiddenFieldModified,
                            format!("Diary section '{section}' cannot be modified by AI."),
                        ));
                    }
                };
                check_rev(&tx, "diary_entries", id, *expected_rev)?;
                snapshots.push(capture_row(&tx, "diary_entries", id)?);
                let sql = format!("UPDATE diary_entries SET {col} = ?1, rev = rev + 1, updated_at = ?2 WHERE id = ?3");
                tx.execute(&sql, params![content, now, id]).map_err(db_err)?;
            }
            ModifyAction::ArchiveDiaryEntry { id, expected_rev } => {
                check_rev(&tx, "diary_entries", id, *expected_rev)?;
                snapshots.push(capture_row(&tx, "diary_entries", id)?);
                tx.execute("UPDATE diary_entries SET archived = 1, rev = rev + 1, updated_at = ?1 WHERE id = ?2", params![now, id])
                    .map_err(db_err)?;
            }
            ModifyAction::UpdateWeeklyPlan { week_start_date, main_focus, notes } => {
                snapshots.push(capture_row(&tx, "weekly_plans", week_start_date)?);
                tx.execute(
                    "INSERT INTO weekly_plans (week_start_date, main_focus, notes, rev, updated_at)
                     VALUES (?1, ?2, ?3, 1, ?4)
                     ON CONFLICT(week_start_date) DO UPDATE SET
                        main_focus = excluded.main_focus,
                        notes = excluded.notes,
                        rev = weekly_plans.rev + 1,
                        updated_at = excluded.updated_at",
                    params![week_start_date, main_focus, notes, now],
                )
                .map_err(db_err)?;
            }
            ModifyAction::UpdateMonthlyPlan { month_key, main_focus, notes } => {
                snapshots.push(capture_row(&tx, "monthly_plans", month_key)?);
                tx.execute(
                    "INSERT INTO monthly_plans (month_key, main_focus, notes, rev, updated_at)
                     VALUES (?1, ?2, ?3, 1, ?4)
                     ON CONFLICT(month_key) DO UPDATE SET
                        main_focus = excluded.main_focus,
                        notes = excluded.notes,
                        rev = monthly_plans.rev + 1,
                        updated_at = excluded.updated_at",
                    params![month_key, main_focus, notes, now],
                )
                .map_err(db_err)?;
            }
            ModifyAction::CreateRoadmap { title, description } => {
                let id = Uuid::now_v7().to_string();
                snapshots.push(capture_row(&tx, "roadmaps", &id)?);
                tx.execute(
                    "INSERT INTO roadmaps (id, title, description, status, nodes_json, edges_json, side_quests_json, rev, updated_at)
                     VALUES (?1, ?2, ?3, 'draft', '[]', '[]', '[]', 1, ?4)",
                    params![id, title, description, now],
                )
                .map_err(db_err)?;
            }
            ModifyAction::UpdateRoadmapNodeMapping { roadmap_id, expected_rev, node_id, skill_id } => {
                check_rev(&tx, "roadmaps", roadmap_id, *expected_rev)?;
                snapshots.push(capture_row(&tx, "roadmaps", roadmap_id)?);
                let nodes_raw: String = tx
                    .query_row("SELECT nodes_json FROM roadmaps WHERE id = ?1", params![roadmap_id], |r| r.get(0))
                    .map_err(db_err)?;
                let mut nodes: Vec<Value> = serde_json::from_str(&nodes_raw).unwrap_or_default();
                for n in &mut nodes {
                    if n.get("id").and_then(|v| v.as_str()) == Some(node_id.as_str()) {
                        if let Some(obj) = n.as_object_mut() {
                            obj.insert(
                                "skill_id".into(),
                                skill_id.clone().map(Value::String).unwrap_or(Value::Null),
                            );
                        }
                    }
                }
                let updated_nodes = serde_json::to_string(&nodes).unwrap_or_else(|_| "[]".into());
                tx.execute(
                    "UPDATE roadmaps SET nodes_json = ?1, rev = rev + 1, updated_at = ?2 WHERE id = ?3",
                    params![updated_nodes, now, roadmap_id],
                )
                .map_err(db_err)?;
            }
            ModifyAction::ArchiveRoadmap { id, expected_rev } => {
                check_rev(&tx, "roadmaps", id, *expected_rev)?;
                snapshots.push(capture_row(&tx, "roadmaps", id)?);
                tx.execute("UPDATE roadmaps SET archived = 1, rev = rev + 1, updated_at = ?1 WHERE id = ?2", params![now, id])
                    .map_err(db_err)?;
            }
        }
    }

    let snapshot_id = save_undo_snapshot(&tx, Some(proposal_id), &summary, &snapshots)?;
    tx.execute(
        "UPDATE ai_proposals SET status = 'applied', undo_snapshot_id = ?1, resolved_at = ?2 WHERE id = ?3",
        params![snapshot_id, now, proposal_id],
    )
    .map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(snapshot_id)
}

pub fn reject_proposal(conn: &Connection, proposal_id: &str) -> AppResult<()> {
    let now = now_iso_utc();
    let changed = conn
        .execute(
            "UPDATE ai_proposals SET status = 'rejected', resolved_at = ?1 WHERE id = ?2 AND status = 'pending'",
            params![now, proposal_id],
        )
        .map_err(db_err)?;
    if changed == 0 {
        return Err(AppError::new(
            ErrorCode::Conflict,
            "Proposal could not be rejected (not found or already resolved).",
        ));
    }
    Ok(())
}

/// Deterministic 1-click Undo of an applied AI proposal. Preserves `ai_usage_ledger`.
pub fn undo_proposal(conn: &mut Connection, proposal_id: &str) -> AppResult<()> {
    let tx = conn.transaction().map_err(db_err)?;
    let (status, snapshot_id): (String, Option<String>) = tx
        .query_row(
            "SELECT status, undo_snapshot_id FROM ai_proposals WHERE id = ?1",
            params![proposal_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| AppError::new(ErrorCode::NotFound, "AI proposal not found."))?;
    if status != "applied" {
        return Err(AppError::new(
            ErrorCode::UndoUnavailable,
            "Only applied proposals can be undone.",
        ));
    }
    let sid = snapshot_id.ok_or_else(|| {
        AppError::new(ErrorCode::UndoUnavailable, "No undo snapshot attached to proposal.")
    })?;
    apply_undo_snapshot(&tx, &sid)?;
    let now = now_iso_utc();
    tx.execute(
        "UPDATE ai_proposals SET status = 'undone', resolved_at = ?1 WHERE id = ?2",
        params![now, proposal_id],
    )
    .map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(())
}

pub fn list_proposals(conn: &Connection) -> AppResult<Vec<StoredProposal>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, provider, model, summary, diff_cards_json, digest_sha256, status, undo_snapshot_id, created_at, expires_at, resolved_at
             FROM ai_proposals ORDER BY created_at DESC LIMIT 50",
        )
        .map_err(db_err)?;
    let mapped = stmt
        .query_map([], |row| {
            let diff_raw: String = row.get(4)?;
            let diff_cards: Vec<DiffCard> = serde_json::from_str(&diff_raw).unwrap_or_default();
            Ok(StoredProposal {
                id: row.get(0)?,
                provider: row.get(1)?,
                model: row.get(2)?,
                summary: row.get(3)?,
                diff_cards,
                digest_sha256: row.get(5)?,
                status: row.get(6)?,
                undo_snapshot_id: row.get(7)?,
                created_at: row.get(8)?,
                expires_at: row.get(9)?,
                resolved_at: row.get(10)?,
            })
        })
        .map_err(db_err)?;
    Ok(mapped.filter_map(Result::ok).collect())
}
