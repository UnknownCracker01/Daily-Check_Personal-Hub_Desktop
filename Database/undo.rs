use crate::{db_err, now_iso_utc};
use daily_check_error::{AppError, AppResult, ErrorCode};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TableRowSnapshot {
    pub table: String,
    pub pk_column: String,
    pub pk_value: String,
    /// None means row did not exist before the mutation (undo should delete it).
    pub previous_row: Option<Map<String, Value>>,
}

const ALLOWED_SNAPSHOT_TABLES: &[(&str, &str)] = &[
    ("tasks", "id"),
    ("skills", "id"),
    ("diary_entries", "id"),
    ("weekly_plans", "week_start_date"),
    ("monthly_plans", "month_key"),
    ("roadmaps", "id"),
    ("calendar_events", "id"),
    ("learning_history", "id"),
];

fn pk_col_for(table: &str) -> AppResult<&'static str> {
    ALLOWED_SNAPSHOT_TABLES
        .iter()
        .find(|(t, _)| *t == table)
        .map(|(_, pk)| *pk)
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::ForbiddenFieldModified,
                format!("Undo snapshot refused for table '{table}'."),
            )
        })
}

pub fn capture_row(conn: &Connection, table: &str, pk_value: &str) -> AppResult<TableRowSnapshot> {
    let pk_col = pk_col_for(table)?;
    let sql = format!("SELECT * FROM {table} WHERE {pk_col} = ?1");
    let mut stmt = conn.prepare(&sql).map_err(db_err)?;
    let col_names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();

    let mut rows = stmt.query(params![pk_value]).map_err(db_err)?;
    let previous_row = if let Some(row) = rows.next().map_err(db_err)? {
        let mut map = Map::new();
        for (i, col) in col_names.iter().enumerate() {
            let val_ref = row.get_ref(i).map_err(db_err)?;
            let val = match val_ref {
                rusqlite::types::ValueRef::Null => Value::Null,
                rusqlite::types::ValueRef::Integer(n) => Value::from(n),
                rusqlite::types::ValueRef::Real(f) => serde_json::Number::from_f64(f)
                    .map(Value::Number)
                    .unwrap_or(Value::Null),
                rusqlite::types::ValueRef::Text(bytes) => {
                    Value::String(String::from_utf8_lossy(bytes).to_string())
                }
                rusqlite::types::ValueRef::Blob(_) => Value::Null,
            };
            map.insert(col.clone(), val);
        }
        Some(map)
    } else {
        None
    };

    Ok(TableRowSnapshot {
        table: table.to_string(),
        pk_column: pk_col.to_string(),
        pk_value: pk_value.to_string(),
        previous_row,
    })
}

pub fn save_undo_snapshot(
    conn: &Connection,
    proposal_id: Option<&str>,
    label: &str,
    rows: &[TableRowSnapshot],
) -> AppResult<String> {
    let id = Uuid::now_v7().to_string();
    let json = serde_json::to_string(rows).map_err(|e| {
        AppError::new(ErrorCode::InternalError, "Failed to serialize undo snapshot.")
            .with_internal(e.to_string())
    })?;
    let now = now_iso_utc();
    conn.execute(
        "INSERT INTO undo_snapshots (id, proposal_id, label, before_rows_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![id, proposal_id, label, json, now],
    )
    .map_err(db_err)?;
    Ok(id)
}

/// Restores all rows recorded in an undo snapshot deterministically.
/// Never touches `ai_usage_ledger`.
pub fn apply_undo_snapshot(conn: &Connection, snapshot_id: &str) -> AppResult<()> {
    let (raw_json, undone_at): (String, Option<String>) = conn
        .query_row(
            "SELECT before_rows_json, undone_at FROM undo_snapshots WHERE id = ?1",
            params![snapshot_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|_| {
            AppError::new(
                ErrorCode::UndoUnavailable,
                "The requested undo snapshot could not be found.",
            )
        })?;

    if undone_at.is_some() {
        return Err(AppError::new(
            ErrorCode::Conflict,
            "This change has already been undone.",
        ));
    }

    let entries: Vec<TableRowSnapshot> = serde_json::from_str(&raw_json).map_err(|e| {
        AppError::new(ErrorCode::DatabaseError, "Undo snapshot data is invalid.")
            .with_internal(e.to_string())
    })?;

    // Reverse order preserves FK cleanliness
    for entry in entries.iter().rev() {
        let pk_col = pk_col_for(&entry.table)?;
        match &entry.previous_row {
            None => {
                let sql = format!("DELETE FROM {} WHERE {} = ?1", entry.table, pk_col);
                conn.execute(&sql, params![entry.pk_value]).map_err(db_err)?;
            }
            Some(row_map) => {
                let cols: Vec<String> = row_map.keys().cloned().collect();
                let placeholders: Vec<String> =
                    (1..=cols.len()).map(|i| format!("?{i}")).collect();
                let sql = format!(
                    "INSERT OR REPLACE INTO {} ({}) VALUES ({})",
                    entry.table,
                    cols.join(", "),
                    placeholders.join(", ")
                );
                let values: Vec<rusqlite::types::Value> = cols
                    .iter()
                    .map(|c| json_to_sql(&row_map[c]))
                    .collect();
                conn.execute(&sql, rusqlite::params_from_iter(values))
                    .map_err(db_err)?;
            }
        }
    }

    let now = now_iso_utc();
    conn.execute(
        "UPDATE undo_snapshots SET undone_at = ?1 WHERE id = ?2",
        params![now, snapshot_id],
    )
    .map_err(db_err)?;
    Ok(())
}

pub fn json_to_sql(v: &Value) -> rusqlite::types::Value {
    match v {
        Value::Null => rusqlite::types::Value::Null,
        Value::Bool(b) => rusqlite::types::Value::Integer(if *b { 1 } else { 0 }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                rusqlite::types::Value::Integer(i)
            } else if let Some(u) = n.as_u64() {
                rusqlite::types::Value::Integer(u as i64)
            } else {
                rusqlite::types::Value::Real(n.as_f64().unwrap_or(0.0))
            }
        }
        Value::String(s) => rusqlite::types::Value::Text(s.clone()),
        other => rusqlite::types::Value::Text(other.to_string()),
    }
}
