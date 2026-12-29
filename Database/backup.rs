use crate::undo::json_to_sql;
use crate::{db_err, now_iso_utc, WorkspaceDb};
use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::crypto::backup_envelope::{
    decrypt_backup_envelope, encrypt_backup_bytes, EncryptedBackupEnvelope, ENVELOPE_MAGIC,
};
use daily_check_security::crypto::kdf::KdfParams;
use daily_check_security::middleware::write_freeze::WriteFreezeCoordinator;
use daily_check_security::validators::json_guard::{parse_strict_json, DEFAULT_MAX_JSON_BYTES};
use daily_check_setter::{migrate_backup_json, MigrationPreview, CURRENT_SCHEMA_VERSION};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use zeroize::Zeroizing;

/// Strictly ordered for FK-safe deletion (reverse) and insertion (forward).
/// Never exports passphrases, recovery keys, OS keyring secrets, internal logs, or undo snapshots.
pub const PORTABLE_TABLES_FK_ORDER: &[&str] = &[
    "dropdown_options",
    "skills",
    "tasks",
    "learning_history",
    "diary_entries",
    "calendar_events",
    "weekly_plans",
    "monthly_plans",
    "roadmaps",
    "rubric_evaluations",
    "periodic_reviews",
    "evidence_files",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportBackupResult {
    pub encrypted: bool,
    pub schema_version: u32,
    pub created_at: String,
    pub warning: Option<String>,
    pub payload_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RestoreBackupResult {
    pub preview: MigrationPreview,
    pub migration_notes: Vec<String>,
    pub restored_tables: usize,
    pub restored_records: usize,
}

fn read_table_rows(conn: &Connection, table: &str) -> AppResult<Vec<Value>> {
    let sql = format!("SELECT * FROM {table}");
    let mut stmt = conn.prepare(&sql).map_err(db_err)?;
    let cols: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt.query([]).map_err(db_err)?;
    let mut out = Vec::new();

    while let Some(row) = rows.next().map_err(db_err)? {
        let mut obj = Map::new();
        for (i, col) in cols.iter().enumerate() {
            let val = match row.get_ref(i).map_err(db_err)? {
                rusqlite::types::ValueRef::Null => Value::Null,
                rusqlite::types::ValueRef::Integer(n) => json!(n),
                rusqlite::types::ValueRef::Real(f) => json!(f),
                rusqlite::types::ValueRef::Text(b) => {
                    Value::String(String::from_utf8_lossy(b).to_string())
                }
                rusqlite::types::ValueRef::Blob(_) => Value::Null,
            };
            obj.insert(col.clone(), val);
        }
        out.push(Value::Object(obj));
    }
    Ok(out)
}

pub fn build_portable_payload(db: &WorkspaceDb) -> AppResult<Value> {
    let mut settings_obj = Map::new();
    let mut stmt = db
        .conn()
        .prepare("SELECT key, value_json FROM settings")
        .map_err(db_err)?;
    let mut rows = stmt.query([]).map_err(db_err)?;
    while let Some(row) = rows.next().map_err(db_err)? {
        let k: String = row.get(0).map_err(db_err)?;
        let raw_v: String = row.get(1).map_err(db_err)?;
        let v: Value = serde_json::from_str(&raw_v).unwrap_or(Value::String(raw_v));
        settings_obj.insert(k, v);
    }

    let mut data = Map::new();
    data.insert("settings".into(), Value::Object(settings_obj));
    for &table in PORTABLE_TABLES_FK_ORDER {
        data.insert(table.to_string(), Value::Array(read_table_rows(db.conn(), table)?));
    }

    Ok(json!({
        "schema_version": CURRENT_SCHEMA_VERSION,
        "exported_at": now_iso_utc(),
        "app_version": "1.0.0",
        "data": data
    }))
}

/// Exports a portable JSON backup (encrypted by default) under an active Write-Freeze lease.
pub fn export_backup(
    db: &WorkspaceDb,
    freeze: &WriteFreezeCoordinator,
    ask_first_confirmed: bool,
    backup_passphrase: Option<&str>,
    allow_plaintext: bool,
    kdf_params: KdfParams,
) -> AppResult<ExportBackupResult> {
    if !ask_first_confirmed {
        return Err(AppError::new(
            ErrorCode::BackupConfirmationRequired,
            "Please confirm the backup prompt before exporting your workspace.",
        ));
    }

    let now = now_iso_utc();
    let _lease = freeze.acquire_lease("Exporting workspace backup", now.clone())?;
    db.wal_checkpoint_full()?;

    let payload = build_portable_payload(db)?;
    let plaintext = Zeroizing::new(serde_json::to_vec_pretty(&payload).map_err(|e| {
        AppError::new(ErrorCode::InternalError, "Failed to serialize backup JSON.")
            .with_internal(e.to_string())
    })?);

    if let Some(pass) = backup_passphrase.filter(|p| !p.is_empty()) {
        let envelope = encrypt_backup_bytes(
            &plaintext,
            pass,
            CURRENT_SCHEMA_VERSION,
            now.clone(),
            kdf_params,
        )?;
        let payload_json = serde_json::to_string_pretty(&envelope).map_err(|e| {
            AppError::new(ErrorCode::InternalError, "Failed to serialize encrypted envelope.")
                .with_internal(e.to_string())
        })?;
        db.set_meta("last_backup_at", &now, &now)?;
        Ok(ExportBackupResult {
            encrypted: true,
            schema_version: CURRENT_SCHEMA_VERSION,
            created_at: now,
            warning: None,
            payload_json,
        })
    } else if allow_plaintext {
        let payload_json = String::from_utf8(plaintext.to_vec()).map_err(|_| {
            AppError::new(ErrorCode::InternalError, "Backup UTF-8 encoding failed.")
        })?;
        db.set_meta("last_backup_at", &now, &now)?;
        Ok(ExportBackupResult {
            encrypted: false,
            schema_version: CURRENT_SCHEMA_VERSION,
            created_at: now,
            warning: Some(
                "Plaintext export selected — store this file only inside encrypted offline media."
                    .to_string(),
            ),
            payload_json,
        })
    } else {
        Err(AppError::new(
            ErrorCode::ValidationFailed,
            "Provide a backup passphrase or explicitly opt in to plaintext export.",
        ))
    }
}

/// Unwraps an encrypted backup envelope if detected, otherwise returns the raw JSON bytes.
pub fn unwrap_maybe_encrypted_backup(
    raw_bytes: &[u8],
    passphrase: Option<&str>,
) -> AppResult<Zeroizing<Vec<u8>>> {
    let val = parse_strict_json(raw_bytes, DEFAULT_MAX_JSON_BYTES)?;
    let is_encrypted = val
        .get("magic")
        .and_then(|v| v.as_str())
        .map(|m| m == ENVELOPE_MAGIC)
        .unwrap_or(false);

    if is_encrypted {
        let pass = passphrase.filter(|p| !p.is_empty()).ok_or_else(|| {
            AppError::new(
                ErrorCode::EncryptionError,
                "This backup is encrypted. Enter the backup passphrase to inspect or restore it.",
            )
        })?;
        let env: EncryptedBackupEnvelope = serde_json::from_value(val).map_err(|e| {
            AppError::new(ErrorCode::BackupTampered, "Encrypted backup envelope is malformed.")
                .with_internal(e.to_string())
        })?;
        decrypt_backup_envelope(&env, pass)
    } else {
        Ok(Zeroizing::new(raw_bytes.to_vec()))
    }
}

/// Transactionally restores a portable JSON backup (or encrypted envelope) via `Setter/`
/// under an active Write-Freeze lease, checking foreign keys and SQLite integrity before commit.
pub fn restore_backup(
    db: &mut WorkspaceDb,
    freeze: &WriteFreezeCoordinator,
    raw_bytes: &[u8],
    passphrase: Option<&str>,
    ask_first_confirmed: bool,
    migration_confirmed: bool,
    preserve_dropped_notes: bool,
) -> AppResult<RestoreBackupResult> {
    if !ask_first_confirmed {
        return Err(AppError::new(
            ErrorCode::BackupConfirmationRequired,
            "Please confirm the restore caution notice before replacing workspace data.",
        ));
    }

    let now = now_iso_utc();
    let _lease = freeze.acquire_lease("Restoring workspace from backup", now.clone())?;

    let plaintext = unwrap_maybe_encrypted_backup(raw_bytes, passphrase)?;
    let migrated = migrate_backup_json(&plaintext, migration_confirmed, preserve_dropped_notes)?;
    let data = migrated
        .migrated_payload
        .get("data")
        .and_then(|v| v.as_object())
        .ok_or_else(|| {
            AppError::new(ErrorCode::SchemaValidationFailed, "Migrated payload missing 'data'.")
        })?;

    let tx = db.conn_mut().transaction().map_err(db_err)?;

    // Defer FK checks inside restore transaction while replacing child/parent graphs
    tx.execute_batch("PRAGMA defer_foreign_keys = ON;").map_err(db_err)?;

    // Clear existing portable tables in reverse FK order
    for &table in PORTABLE_TABLES_FK_ORDER.iter().rev() {
        tx.execute(&format!("DELETE FROM {table}"), []).map_err(db_err)?;
    }

    // Restore settings safely
    let explicit_tour_flag = data
        .get("settings")
        .and_then(|v| v.as_object())
        .is_some_and(|s| s.contains_key("has_completed_tour"));
    if let Some(settings) = data.get("settings").and_then(|v| v.as_object()) {
        for (k, v) in settings {
            tx.execute(
                "INSERT INTO settings (key, value_json, updated_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![k, v.to_string(), now],
            )
            .map_err(db_err)?;
        }
    }
    if !explicit_tour_flag {
        let has_user_data = ["tasks", "skills", "learning_history", "diary_entries"]
            .iter()
            .any(|tbl| {
                data.get(*tbl)
                    .and_then(|v| v.as_array())
                    .is_some_and(|arr| !arr.is_empty())
            });
        if has_user_data {
            tx.execute(
                "INSERT INTO settings (key, value_json, updated_at)
                 VALUES ('has_completed_tour', 'true', ?1)
                 ON CONFLICT(key) DO UPDATE SET value_json = 'true', updated_at = excluded.updated_at",
                params![now],
            )
            .map_err(db_err)?;
        }
    }

    let mut restored_records = 0usize;
    let mut restored_tables = 0usize;

    for &table in PORTABLE_TABLES_FK_ORDER {
        let Some(rows) = data.get(table).and_then(|v| v.as_array()) else {
            continue;
        };
        if rows.is_empty() {
            continue;
        }
        restored_tables += 1;

        // Discover valid SQLite columns for this table to guarantee parameterized safe inserts
        let valid_cols: Vec<String> = {
            let mut stmt = tx
                .prepare(&format!("PRAGMA table_info({table})"))
                .map_err(db_err)?;
            let mapped = stmt
                .query_map([], |row| row.get::<_, String>(1))
                .map_err(db_err)?;
            mapped.filter_map(Result::ok).collect()
        };

        for row_val in rows {
            let Some(obj) = row_val.as_object() else {
                continue;
            };
            let mut cols = Vec::new();
            let mut vals = Vec::new();
            for c in &valid_cols {
                if let Some(v) = obj.get(c) {
                    if !v.is_null() {
                        cols.push(c.clone());
                        vals.push(json_to_sql(v));
                    }
                }
            }
            if cols.is_empty() {
                continue;
            }
            let placeholders: Vec<String> = (1..=cols.len()).map(|i| format!("?{i}")).collect();
            let sql = format!(
                "INSERT OR REPLACE INTO {table} ({}) VALUES ({})",
                cols.join(", "),
                placeholders.join(", ")
            );
            tx.execute(&sql, rusqlite::params_from_iter(vals))
                .map_err(db_err)?;
            restored_records += 1;
        }
    }

    // Verify zero FK violations inside transaction before committing
    let fk_errors: i64 = tx
        .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check;", [], |row| {
            row.get(0)
        })
        .unwrap_or(1);
    if fk_errors > 0 {
        return Err(AppError::new(
            ErrorCode::SchemaValidationFailed,
            format!("Restore aborted: {fk_errors} broken relationship link(s) detected."),
        ));
    }

    tx.commit().map_err(db_err)?;
    db.wal_checkpoint_full()?;
    db.set_meta("last_restore_at", &now, &now)?;

    Ok(RestoreBackupResult {
        preview: migrated.preview,
        migration_notes: migrated.notes,
        restored_tables,
        restored_records,
    })
}
