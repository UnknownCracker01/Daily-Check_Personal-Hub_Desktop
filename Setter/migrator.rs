use crate::schema_v3::{backup_schema_v3, expected_v3_columns, CURRENT_SCHEMA_VERSION};
use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::validators::json_guard::{parse_strict_json, DEFAULT_MAX_JSON_BYTES};
use daily_check_security::validators::schema::validate_draft202012;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MigrationDirection {
    SameVersion,
    Upgrade,
    Downgrade,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectionColumnDiff {
    pub collection: String,
    pub added_columns: Vec<String>,
    pub removed_columns: Vec<String>,
    pub renamed_columns: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationPreview {
    pub source_version: u32,
    pub target_version: u32,
    pub direction: MigrationDirection,
    pub requires_confirmation: bool,
    pub summary_message: String,
    pub collection_diffs: Vec<CollectionColumnDiff>,
    pub record_counts: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationResult {
    pub preview: MigrationPreview,
    pub migrated_payload: Value,
    pub notes: Vec<String>,
}

/// Strictly parses a portable JSON backup (depth-32, zero duplicate keys) and inspects
/// version/column differences against the active v3 schema without mutating anything.
pub fn inspect_backup_json(raw_bytes: &[u8]) -> AppResult<MigrationPreview> {
    let parsed = parse_strict_json(raw_bytes, DEFAULT_MAX_JSON_BYTES)?;
    build_preview(&parsed)
}

pub fn build_preview(parsed: &Value) -> AppResult<MigrationPreview> {
    let obj = parsed.as_object().ok_or_else(|| {
        AppError::new(
            ErrorCode::SchemaValidationFailed,
            "Backup JSON root must be an object.",
        )
    })?;

    let source_version = obj
        .get("schema_version")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::SchemaValidationFailed,
                "Backup JSON is missing integer field 'schema_version'.",
            )
        })? as u32;

    if source_version == 0 || source_version > 99 {
        return Err(AppError::new(
            ErrorCode::UnsupportedSchemaVersion,
            format!("Schema version v{source_version} is not supported."),
        ));
    }

    let data = obj
        .get("data")
        .and_then(|v| v.as_object())
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::SchemaValidationFailed,
                "Backup JSON is missing the 'data' object.",
            )
        })?;

    let direction = if source_version == CURRENT_SCHEMA_VERSION {
        MigrationDirection::SameVersion
    } else if source_version < CURRENT_SCHEMA_VERSION {
        MigrationDirection::Upgrade
    } else {
        MigrationDirection::Downgrade
    };

    let mut collection_diffs = Vec::new();
    let mut record_counts = Map::new();

    // Detect legacy v1 daily_logs -> diary_entries rename
    if data.contains_key("daily_logs") && !data.contains_key("diary_entries") {
        collection_diffs.push(CollectionColumnDiff {
            collection: "diary_entries".to_string(),
            added_columns: vec!["headline".into(), "gratitude".into(), "tomorrow_letter".into()],
            removed_columns: vec![],
            renamed_columns: vec![("daily_logs".into(), "diary_entries".into())],
        });
    }

    for &(collection, expected_cols) in expected_v3_columns() {
        let source_key = if collection == "diary_entries"
            && !data.contains_key("diary_entries")
            && data.contains_key("daily_logs")
        {
            "daily_logs"
        } else {
            collection
        };

        let expected_set: BTreeSet<String> =
            expected_cols.iter().map(|s| (*s).to_string()).collect();

        if let Some(arr) = data.get(source_key).and_then(|v| v.as_array()) {
            record_counts.insert(collection.to_string(), json!(arr.len()));
            let mut present_keys: BTreeSet<String> = BTreeSet::new();
            for item in arr {
                if let Some(row) = item.as_object() {
                    for k in row.keys() {
                        present_keys.insert(k.clone());
                    }
                }
            }
            if !arr.is_empty() {
                let added: Vec<String> = expected_set
                    .difference(&present_keys)
                    .cloned()
                    .collect();
                let removed: Vec<String> = present_keys
                    .difference(&expected_set)
                    .cloned()
                    .collect();
                let mut renamed = Vec::new();
                if collection == "tasks" {
                    if present_keys.contains("estimated_hours") && !present_keys.contains("estimated_minutes") {
                        renamed.push(("estimated_hours".into(), "estimated_minutes".into()));
                    }
                    if present_keys.contains("actual_hours") && !present_keys.contains("actual_minutes") {
                        renamed.push(("actual_hours".into(), "actual_minutes".into()));
                    }
                }
                if collection == "skills"
                    && present_keys.contains("total_hours")
                    && !present_keys.contains("total_minutes")
                {
                    renamed.push(("total_hours".into(), "total_minutes".into()));
                }
                if collection == "diary_entries"
                    && present_keys.contains("log_text")
                    && !present_keys.contains("narrative")
                {
                    renamed.push(("log_text".into(), "narrative".into()));
                }

                if !added.is_empty() || !removed.is_empty() || !renamed.is_empty() {
                    collection_diffs.push(CollectionColumnDiff {
                        collection: collection.to_string(),
                        added_columns: added,
                        removed_columns: removed,
                        renamed_columns: renamed,
                    });
                }
            }
        } else {
            record_counts.insert(collection.to_string(), json!(0));
            collection_diffs.push(CollectionColumnDiff {
                collection: collection.to_string(),
                added_columns: expected_cols.iter().map(|s| (*s).to_string()).collect(),
                removed_columns: vec![],
                renamed_columns: vec![],
            });
        }
    }

    // Detect completely unknown collections from newer schema versions (v4+)
    let known_collections: BTreeSet<&str> = expected_v3_columns()
        .iter()
        .map(|(name, _)| *name)
        .chain(std::iter::once("settings"))
        .chain(std::iter::once("daily_logs"))
        .chain(std::iter::once("evidence_files"))
        .collect();
    for k in data.keys() {
        if !known_collections.contains(k.as_str()) {
            collection_diffs.push(CollectionColumnDiff {
                collection: k.clone(),
                added_columns: vec![],
                removed_columns: vec![format!("entire collection '{k}'")],
                renamed_columns: vec![],
            });
        }
    }

    let requires_confirmation =
        direction != MigrationDirection::SameVersion || !collection_diffs.is_empty();

    let summary_message = match direction {
        MigrationDirection::SameVersion if collection_diffs.is_empty() => {
            format!("Backup matches active schema v{CURRENT_SCHEMA_VERSION}. Ready to restore.")
        }
        MigrationDirection::SameVersion => {
            format!(
                "Backup declares schema v{CURRENT_SCHEMA_VERSION}, but {} collection(s) have field differences. Review before restoring.",
                collection_diffs.len()
            )
        }
        MigrationDirection::Upgrade => {
            format!(
                "Older backup detected (v{source_version} → v{CURRENT_SCHEMA_VERSION}). Setter will safely upgrade and populate {} missing field group(s).",
                collection_diffs.len()
            )
        }
        MigrationDirection::Downgrade => {
            format!(
                "Newer backup detected (v{source_version} → v{CURRENT_SCHEMA_VERSION}). Setter will adapt the backup to v{CURRENT_SCHEMA_VERSION} and report {} field/collection difference(s).",
                collection_diffs.len()
            )
        }
    };

    Ok(MigrationPreview {
        source_version,
        target_version: CURRENT_SCHEMA_VERSION,
        direction,
        requires_confirmation,
        summary_message,
        collection_diffs,
        record_counts,
    })
}

/// Safely migrates an older (v1/v2) or newer (v4+) backup JSON into active v3 schema,
/// validates strictly with Draft 2020-12 JSON Schema, and returns preview + notes.
pub fn migrate_backup_json(
    raw_bytes: &[u8],
    user_confirmed_migration: bool,
    preserve_dropped_notes: bool,
) -> AppResult<MigrationResult> {
    let parsed = parse_strict_json(raw_bytes, DEFAULT_MAX_JSON_BYTES)?;
    let preview = build_preview(&parsed)?;

    if preview.requires_confirmation && !user_confirmed_migration {
        return Err(AppError::new(
            ErrorCode::MigrationConfirmationRequired,
            preview.summary_message.clone(),
        ));
    }

    let root = parsed.as_object().unwrap();
    let src_data = root.get("data").and_then(|v| v.as_object()).unwrap();
    let mut notes = Vec::new();
    let mut out_data = Map::new();

    // Settings
    let settings = src_data
        .get("settings")
        .cloned()
        .unwrap_or_else(|| json!({}));
    out_data.insert("settings".to_string(), settings);

    let known_set: BTreeSet<&str> = expected_v3_columns()
        .iter()
        .map(|(n, _)| *n)
        .chain(["settings", "daily_logs", "evidence_files"])
        .collect();

    if preserve_dropped_notes {
        for k in src_data.keys() {
            if !known_set.contains(k.as_str()) {
                notes.push(format!("Dropped unknown future collection '{k}'."));
            }
        }
    }

    let now_ts = root
        .get("exported_at")
        .and_then(|v| v.as_str())
        .unwrap_or("2026-01-01T00:00:00Z")
        .to_string();

    for &(collection, expected_cols) in expected_v3_columns() {
        let src_rows = if collection == "diary_entries"
            && !src_data.contains_key("diary_entries")
            && src_data.contains_key("daily_logs")
        {
            notes.push("Renamed legacy collection 'daily_logs' to 'diary_entries'.".to_string());
            src_data.get("daily_logs").and_then(|v| v.as_array())
        } else {
            src_data.get(collection).and_then(|v| v.as_array())
        };

        let expected_set: BTreeSet<&str> = expected_cols.iter().copied().collect();
        let mut migrated_rows = Vec::new();

        if let Some(rows) = src_rows {
            for (idx, row_val) in rows.iter().enumerate() {
                let Some(src_row) = row_val.as_object() else {
                    continue;
                };
                let mut new_row = Map::new();

                // Copy known columns
                for (k, v) in src_row.iter().map(|(k, v)| (k.as_str(), v)) {
                    if expected_set.contains(k) {
                        new_row.insert(k.to_string(), v.clone());
                    } else if preserve_dropped_notes {
                        let note = format!(
                            "Collection '{collection}' row {idx}: dropped unmapped field '{k}'."
                        );
                        if notes.len() < 150 && !notes.contains(&note) {
                            notes.push(note);
                        }
                    }
                }

                // Apply known column upgrades/renames
                match collection {
                    "tasks" => {
                        if !new_row.contains_key("estimated_minutes") {
                            let mins = src_row
                                .get("estimated_hours")
                                .and_then(|v| v.as_f64())
                                .map(|h| (h * 60.0).round() as i64)
                                .unwrap_or(0);
                            new_row.insert("estimated_minutes".into(), json!(mins));
                        }
                        if !new_row.contains_key("actual_minutes") {
                            let mins = src_row
                                .get("actual_hours")
                                .and_then(|v| v.as_f64())
                                .map(|h| (h * 60.0).round() as i64)
                                .unwrap_or(0);
                            new_row.insert("actual_minutes".into(), json!(mins));
                        }
                        new_row.entry("task_kind").or_insert_with(|| json!("independent_daily"));
                        new_row.entry("priority").or_insert_with(|| json!("Medium"));
                        new_row.entry("status").or_insert_with(|| json!("Not Started"));
                        new_row.entry("progress_pct").or_insert_with(|| json!(0));
                        new_row.entry("depends_on_json").or_insert_with(|| json!("[]"));
                        new_row.entry("dependency_status").or_insert_with(|| json!("ready"));
                        new_row.entry("archived").or_insert_with(|| json!(0));
                        new_row.entry("rev").or_insert_with(|| json!(1));
                        new_row.entry("updated_at").or_insert_with(|| json!(now_ts));
                    }
                    "skills" => {
                        if !new_row.contains_key("total_minutes") {
                            let mins = src_row
                                .get("total_hours")
                                .and_then(|v| v.as_f64())
                                .map(|h| (h * 60.0).round() as i64)
                                .unwrap_or(0);
                            new_row.insert("total_minutes".into(), json!(mins));
                        }
                        new_row.entry("sub_skills_json").or_insert_with(|| json!("[]"));
                        new_row.entry("current_level").or_insert_with(|| json!(1));
                        new_row.entry("target_level").or_insert_with(|| json!(4));
                        new_row.entry("progress_pct").or_insert_with(|| json!(0));
                        new_row.entry("confidence").or_insert_with(|| json!(3));
                        new_row.entry("archived").or_insert_with(|| json!(0));
                        new_row.entry("rev").or_insert_with(|| json!(1));
                        new_row.entry("updated_at").or_insert_with(|| json!(now_ts));
                    }
                    "diary_entries" => {
                        if !new_row.contains_key("narrative") {
                            let txt = src_row
                                .get("log_text")
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            new_row.insert("narrative".into(), json!(txt));
                        }
                        new_row.entry("headline").or_insert_with(|| json!("Daily Reflection"));
                        new_row.entry("mood").or_insert_with(|| json!("Calm"));
                        new_row.entry("daily_intention").or_insert_with(|| json!(""));
                        new_row.entry("events_text").or_insert_with(|| json!(""));
                        new_row.entry("key_takeaways").or_insert_with(|| json!(""));
                        new_row.entry("gratitude").or_insert_with(|| json!(""));
                        new_row.entry("tomorrow_letter").or_insert_with(|| json!(""));
                        new_row.entry("archived").or_insert_with(|| json!(0));
                        new_row.entry("rev").or_insert_with(|| json!(1));
                        new_row.entry("updated_at").or_insert_with(|| json!(now_ts));
                    }
                    "learning_history" => {
                        if !new_row.contains_key("minutes_spent") {
                            let mins = src_row
                                .get("hours_spent")
                                .and_then(|v| v.as_f64())
                                .map(|h| (h * 60.0).round() as i64)
                                .unwrap_or(0);
                            new_row.insert("minutes_spent".into(), json!(mins));
                        }
                        new_row.entry("rev").or_insert_with(|| json!(1));
                        new_row.entry("updated_at").or_insert_with(|| json!(now_ts));
                    }
                    _ => {}
                }

                // Fill any remaining missing columns as empty string/null cleanly
                for col in expected_cols {
                    if !new_row.contains_key(*col) {
                        new_row.insert((*col).to_string(), Value::Null);
                    }
                }
                migrated_rows.push(Value::Object(new_row));
            }
        }

        out_data.insert(collection.to_string(), Value::Array(migrated_rows));
    }

    // Preserve optional evidence_files metadata array when present in source backups
    if let Some(ev) = src_data.get("evidence_files").and_then(|v| v.as_array()) {
        out_data.insert("evidence_files".to_string(), Value::Array(ev.clone()));
    }

    let mut migrated = Map::new();
    migrated.insert("schema_version".into(), json!(CURRENT_SCHEMA_VERSION));
    migrated.insert("exported_at".into(), json!(now_ts));
    if let Some(app_ver) = root.get("app_version").and_then(|v| v.as_str()) {
        migrated.insert("app_version".into(), json!(app_ver));
    }
    if !notes.is_empty() {
        migrated.insert("_migration_notes".into(), json!(notes));
    }
    migrated.insert("data".into(), Value::Object(out_data));

    let migrated_value = Value::Object(migrated);
    validate_draft202012(&backup_schema_v3(), &migrated_value)?;

    Ok(MigrationResult {
        preview,
        migrated_payload: migrated_value,
        notes,
    })
}
