use crate::{db_err, now_iso_utc, WorkspaceDb};
use daily_check_error::{AppError, AppResult, ErrorCode};
use rusqlite::params;
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use uuid::Uuid;

const EMBEDDED_OFFICE_WORKER: &str = include_str!("../Dropdowns/OfficeWorker/preset.json");
const EMBEDDED_SCHOOL_STUDENT: &str = include_str!("../Dropdowns/SchoolStudent/preset.json");
const EMBEDDED_COLLEGE_STUDENT: &str = include_str!("../Dropdowns/CollegeStudent/preset.json");
const EMBEDDED_DEFAULT_SETTINGS: &str = include_str!("../Settings/defaults.json");

#[derive(Debug, Deserialize)]
struct PresetFile {
    preset_id: String,
    categories: BTreeMap<String, Vec<PresetOption>>,
}

#[derive(Debug, Deserialize)]
struct PresetOption {
    value: String,
    label: String,
    color_token: String,
    sort_order: i64,
}

fn load_preset_json(preset_id: &str, data_root: Option<&Path>) -> AppResult<String> {
    if let Some(root) = data_root {
        let p = root.join("Dropdowns").join(preset_id).join("preset.json");
        if p.exists() {
            return fs::read_to_string(&p).map_err(|e| {
                AppError::new(
                    ErrorCode::DatabaseError,
                    format!("Failed to load dropdown preset '{preset_id}' from disk."),
                )
                .with_internal(e.to_string())
            });
        }
    }
    match preset_id {
        "OfficeWorker" => Ok(EMBEDDED_OFFICE_WORKER.to_string()),
        "SchoolStudent" => Ok(EMBEDDED_SCHOOL_STUDENT.to_string()),
        "CollegeStudent" => Ok(EMBEDDED_COLLEGE_STUDENT.to_string()),
        other => Err(AppError::new(
            ErrorCode::ValidationFailed,
            format!("Unknown starter preset '{other}'."),
        )),
    }
}

pub fn seed_workspace_defaults(
    db: &WorkspaceDb,
    preset_id: &str,
    timezone: &str,
    week_start: &str,
    data_root: Option<&Path>,
) -> AppResult<()> {
    let now = now_iso_utc();
    let settings_raw = if let Some(root) = data_root {
        let p = root.join("Settings").join("defaults.json");
        if p.exists() {
            fs::read_to_string(p).unwrap_or_else(|_| EMBEDDED_DEFAULT_SETTINGS.to_string())
        } else {
            EMBEDDED_DEFAULT_SETTINGS.to_string()
        }
    } else {
        EMBEDDED_DEFAULT_SETTINGS.to_string()
    };

    let mut settings_val: Value = serde_json::from_str(&settings_raw).map_err(|e| {
        AppError::new(ErrorCode::DatabaseError, "Default settings JSON is invalid.")
            .with_internal(e.to_string())
    })?;

    if let Some(obj) = settings_val.as_object_mut() {
        obj.insert("timezone".into(), Value::String(timezone.to_string()));
        obj.insert("week_start".into(), Value::String(week_start.to_string()));
        obj.insert("starter_preset".into(), Value::String(preset_id.to_string()));
        for (k, v) in obj.iter() {
            db.conn()
                .execute(
                    "INSERT OR IGNORE INTO settings (key, value_json, updated_at) VALUES (?1, ?2, ?3)",
                    params![k, v.to_string(), now],
                )
                .map_err(db_err)?;
        }
    }

    // Seed dropdown options from external JSON preset pack
    let preset_raw = load_preset_json(preset_id, data_root)?;
    let preset: PresetFile = serde_json::from_str(&preset_raw).map_err(|e| {
        AppError::new(ErrorCode::DatabaseError, "Dropdown preset JSON is invalid.")
            .with_internal(e.to_string())
    })?;

    for (category, options) in preset.categories {
        for opt in options {
            let id = Uuid::now_v7().to_string();
            db.conn()
                .execute(
                    "INSERT OR IGNORE INTO dropdown_options
                     (id, category, value, label, color_token, sort_order, is_active, is_preset)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 1)",
                    params![id, category, opt.value, opt.label, opt.color_token, opt.sort_order],
                )
                .map_err(db_err)?;
        }
    }

    db.set_meta("starter_preset", &preset.preset_id, &now)?;
    db.set_meta(
        "guide_state_json",
        r#"{"completed":false,"skipped":false,"current_step":0}"#,
        &now,
    )?;
    Ok(())
}

/// Inserts default preset options ONLY for categories that currently have 0 preset rows,
/// preserving all user renames, reorders, and active/disabled toggles on existing categories.
pub fn ensure_missing_preset_options(
    db: &WorkspaceDb,
    data_root: Option<&Path>,
) -> AppResult<()> {
    let preset_id = db
        .get_meta("starter_preset")?
        .unwrap_or_else(|| "OfficeWorker".to_string());
    let Ok(preset_raw) = load_preset_json(&preset_id, data_root) else {
        return Ok(());
    };
    let Ok(preset) = serde_json::from_str::<PresetFile>(&preset_raw) else {
        return Ok(());
    };
    for (category, options) in preset.categories {
        let existing: i64 = db
            .conn()
            .query_row(
                "SELECT COUNT(*) FROM dropdown_options WHERE category = ?1 AND is_preset = 1",
                params![category],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if existing > 0 {
            continue;
        }
        for opt in options {
            let id = Uuid::now_v7().to_string();
            db.conn()
                .execute(
                    "INSERT OR IGNORE INTO dropdown_options
                     (id, category, value, label, color_token, sort_order, is_active, is_preset)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 1)",
                    params![id, category, opt.value, opt.label, opt.color_token, opt.sort_order],
                )
                .map_err(db_err)?;
        }
    }
    Ok(())
}
