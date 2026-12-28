use crate::permissions::{scan_for_prompt_injection, wrap_untrusted_workspace_data};
use daily_check_database::db_err;
use daily_check_error::AppResult;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadModeScopes {
    #[serde(default = "yes")]
    pub tasks: bool,
    #[serde(default = "yes")]
    pub skills: bool,
    #[serde(default = "yes")]
    pub learning_history: bool,
    #[serde(default = "yes")]
    pub diary: bool,
    #[serde(default = "yes")]
    pub planners: bool,
    #[serde(default = "yes")]
    pub roadmaps: bool,
    #[serde(default = "yes")]
    pub analytics: bool,
}

fn yes() -> bool {
    true
}

impl Default for ReadModeScopes {
    fn default() -> Self {
        Self {
            tasks: true,
            skills: true,
            learning_history: true,
            diary: true,
            planners: true,
            roadmaps: true,
            analytics: true,
        }
    }
}

fn query_rows_limited(conn: &Connection, sql: &str, limit: usize) -> AppResult<Vec<Value>> {
    let mut stmt = conn.prepare(sql).map_err(db_err)?;
    let cols: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt.query([]).map_err(db_err)?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(db_err)? {
        if out.len() >= limit {
            break;
        }
        let mut obj = Map::new();
        for (i, c) in cols.iter().enumerate() {
            let v = match row.get_ref(i).map_err(db_err)? {
                rusqlite::types::ValueRef::Null => Value::Null,
                rusqlite::types::ValueRef::Integer(n) => json!(n),
                rusqlite::types::ValueRef::Real(f) => json!(f),
                rusqlite::types::ValueRef::Text(b) => {
                    Value::String(String::from_utf8_lossy(b).to_string())
                }
                rusqlite::types::ValueRef::Blob(_) => Value::Null,
            };
            obj.insert(c.clone(), v);
        }
        out.push(Value::Object(obj));
    }
    Ok(out)
}

/// Strictly read-only context assembler (takes immutable `&Connection`, zero write authority).
pub fn assemble_read_context_payload(
    conn: &Connection,
    scopes: &ReadModeScopes,
    question: &str,
) -> AppResult<String> {
    scan_for_prompt_injection(question)?;

    let mut ctx = Map::new();
    if scopes.tasks {
        ctx.insert(
            "tasks".into(),
            Value::Array(query_rows_limited(
                conn,
                "SELECT id, task_name, task_kind, priority, status, start_date, due_date, progress_pct, area, skill_id FROM tasks WHERE archived = 0 ORDER BY due_date ASC LIMIT 60",
                60,
            )?),
        );
    }
    if scopes.skills {
        ctx.insert(
            "skills".into(),
            Value::Array(query_rows_limited(
                conn,
                "SELECT id, skill_name, category, current_level, target_level, total_minutes, overall_status, next_goal FROM skills WHERE archived = 0 LIMIT 40",
                40,
            )?),
        );
    }
    if scopes.learning_history {
        ctx.insert(
            "learning_history".into(),
            Value::Array(query_rows_limited(
                conn,
                "SELECT skill_id, activity_focus, start_date, minutes_spent, outcome FROM learning_history ORDER BY start_date DESC LIMIT 30",
                30,
            )?),
        );
    }
    if scopes.diary {
        ctx.insert(
            "diary_entries".into(),
            Value::Array(query_rows_limited(
                conn,
                "SELECT entry_date, headline, mood, daily_intention, key_takeaways FROM diary_entries WHERE archived = 0 ORDER BY entry_date DESC LIMIT 14",
                14,
            )?),
        );
    }
    if scopes.planners {
        ctx.insert(
            "weekly_plans".into(),
            Value::Array(query_rows_limited(
                conn,
                "SELECT week_start_date, main_focus, priorities_json FROM weekly_plans ORDER BY week_start_date DESC LIMIT 4",
                4,
            )?),
        );
        ctx.insert(
            "monthly_plans".into(),
            Value::Array(query_rows_limited(
                conn,
                "SELECT month_key, main_focus, goals_json FROM monthly_plans ORDER BY month_key DESC LIMIT 2",
                2,
            )?),
        );
    }
    if scopes.roadmaps {
        ctx.insert(
            "roadmaps".into(),
            Value::Array(query_rows_limited(
                conn,
                "SELECT id, title, status, nodes_json, edges_json FROM roadmaps WHERE archived = 0 LIMIT 10",
                10,
            )?),
        );
    }
    if scopes.analytics {
        let active: i64 = conn
            .query_row("SELECT COUNT(*) FROM tasks WHERE archived = 0 AND status NOT IN ('Completed','Done','Submitted')", [], |r| r.get(0))
            .unwrap_or(0);
        let learning_mins: i64 = conn
            .query_row("SELECT COALESCE(SUM(minutes_spent), 0) FROM learning_history", [], |r| r.get(0))
            .unwrap_or(0);
        ctx.insert(
            "analytics_summary".into(),
            json!({ "active_tasks": active, "total_learning_minutes": learning_mins }),
        );
    }

    let raw_json = serde_json::to_string_pretty(&Value::Object(ctx)).unwrap_or_else(|_| "{}".into());
    Ok(wrap_untrusted_workspace_data(&raw_json))
}
