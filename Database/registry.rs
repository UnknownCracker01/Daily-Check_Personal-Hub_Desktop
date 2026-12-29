use crate::{DB_FILENAME, VAULT_HEADER_FILENAME};
use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::crypto::fs_guard::{
    ensure_private_dir_0700, refuse_symlink, write_private_file_0600,
};
use daily_check_security::crypto::vault::VaultHeader;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub const WORKSPACES_DIR_NAME: &str = "workspaces";
pub const REGISTRY_FILENAME: &str = "registry.json";
pub const PROFILE_VAULT_FILENAME: &str = "vault.json";
pub const DEFAULT_INACTIVITY_DELETE_DAYS: u32 = 90;
pub const INACTIVITY_WARNING_THRESHOLD_DAYS: i64 = 14;
pub const MS_PER_DAY: i64 = 86_400_000;

/// Minimal unencrypted device-level metadata index entry.
/// NEVER stores passphrases, recovery keys, master keys, API keys, or user content.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkspaceRegistryEntry {
    pub workspace_id: String,
    pub display_name: String,
    pub preset: String,
    pub last_unlocked_ms: i64,
    #[serde(default = "default_inactivity_days")]
    pub inactivity_delete_days: u32,
    #[serde(default = "default_auto_delete_enabled")]
    pub auto_delete_enabled: bool,
}

fn default_inactivity_days() -> u32 {
    DEFAULT_INACTIVITY_DELETE_DAYS
}

fn default_auto_delete_enabled() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExpiredWorkspaceNotice {
    pub workspace_id: String,
    pub display_name: String,
    pub preset: String,
    pub inactive_days: i64,
    pub policy_days: u32,
    pub removed_at_ms: i64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkspaceRegistryFile {
    #[serde(default = "default_registry_version")]
    pub version: u32,
    #[serde(default)]
    pub profiles: Vec<WorkspaceRegistryEntry>,
    #[serde(default)]
    pub removal_notices: Vec<ExpiredWorkspaceNotice>,
}

fn default_registry_version() -> u32 {
    1
}

impl Default for WorkspaceRegistryFile {
    fn default() -> Self {
        Self {
            version: 1,
            profiles: Vec::new(),
            removal_notices: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProfileStatusView {
    pub workspace_id: String,
    pub display_name: String,
    pub preset: String,
    pub last_unlocked_ms: i64,
    pub inactivity_delete_days: u32,
    pub auto_delete_enabled: bool,
    pub inactive_days: i64,
    pub days_remaining: Option<i64>,
    pub inactivity_warning: bool,
}

impl WorkspaceRegistryEntry {
    pub fn to_status_view(&self, now_ms: i64) -> ProfileStatusView {
        let elapsed_ms = (now_ms - self.last_unlocked_ms).max(0);
        let inactive_days = elapsed_ms / MS_PER_DAY;
        let (days_remaining, inactivity_warning) =
            if self.auto_delete_enabled && self.inactivity_delete_days > 0 {
                let limit_ms = (self.inactivity_delete_days as i64) * MS_PER_DAY;
                let rem_ms = (limit_ms - elapsed_ms).max(0);
                let days_rem = (rem_ms + MS_PER_DAY - 1) / MS_PER_DAY;
                (Some(days_rem), days_rem <= INACTIVITY_WARNING_THRESHOLD_DAYS)
            } else {
                (None, false)
            };
        ProfileStatusView {
            workspace_id: self.workspace_id.clone(),
            display_name: self.display_name.clone(),
            preset: self.preset.clone(),
            last_unlocked_ms: self.last_unlocked_ms,
            inactivity_delete_days: self.inactivity_delete_days,
            auto_delete_enabled: self.auto_delete_enabled,
            inactive_days,
            days_remaining,
            inactivity_warning,
        }
    }
}

pub fn validate_workspace_id(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            "Invalid workspace identifier.",
        ));
    }
    let parsed = Uuid::parse_str(trimmed).map_err(|_| {
        AppError::new(
            ErrorCode::InvalidPath,
            "Workspace identifier must be a valid UUID.",
        )
    })?;
    let canonical = parsed.hyphenated().to_string();
    if canonical != trimmed.to_ascii_lowercase() {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            "Workspace identifier must be a canonical UUID.",
        ));
    }
    Ok(canonical)
}

pub fn workspaces_root_dir(device_dir: &Path) -> PathBuf {
    device_dir.join(WORKSPACES_DIR_NAME)
}

pub fn registry_path(device_dir: &Path) -> PathBuf {
    workspaces_root_dir(device_dir).join(REGISTRY_FILENAME)
}

pub fn safe_workspace_dir(device_dir: &Path, workspace_id: &str) -> AppResult<PathBuf> {
    let clean_id = validate_workspace_id(workspace_id)?;
    refuse_symlink(device_dir)?;
    let ws_root = workspaces_root_dir(device_dir);
    refuse_symlink(&ws_root)?;
    let target = ws_root.join(&clean_id);
    refuse_symlink(&target)?;
    Ok(target)
}

/// Migrates a legacy single-workspace layout (`<device_dir>/workspace.vault.json`,
/// `workspace.db`, `storage/`) into `<device_dir>/workspaces/<workspace_id>/`.
fn maybe_migrate_legacy_workspace(device_dir: &Path, now_ms: i64) -> AppResult<()> {
    let reg_file = registry_path(device_dir);
    let legacy_vault = device_dir.join(VAULT_HEADER_FILENAME);
    if reg_file.exists() || !legacy_vault.exists() {
        return Ok(());
    }
    refuse_symlink(&legacy_vault)?;
    let raw = fs::read_to_string(&legacy_vault).map_err(|e| {
        AppError::new(ErrorCode::DatabaseError, "Could not read legacy vault header.")
            .with_internal(e.to_string())
    })?;
    let header: VaultHeader = serde_json::from_str(&raw).map_err(|e| {
        AppError::new(
            ErrorCode::EncryptionError,
            "Legacy vault header file is corrupted.",
        )
        .with_internal(e.to_string())
    })?;
    let ws_id = validate_workspace_id(&header.workspace_id)?;
    let dest_dir = safe_workspace_dir(device_dir, &ws_id)?;
    ensure_private_dir_0700(device_dir)?;
    ensure_private_dir_0700(&workspaces_root_dir(device_dir))?;
    ensure_private_dir_0700(&dest_dir)?;

    let dest_vault = dest_dir.join(PROFILE_VAULT_FILENAME);
    write_private_file_0600(&dest_vault, raw.as_bytes())?;
    let _ = fs::remove_file(&legacy_vault);

    for suffix in ["", "-wal", "-shm"] {
        let name = format!("{DB_FILENAME}{suffix}");
        let src = device_dir.join(&name);
        if src.exists() {
            refuse_symlink(&src)?;
            let dst = dest_dir.join(&name);
            fs::rename(&src, &dst).map_err(|e| {
                AppError::new(
                    ErrorCode::DatabaseError,
                    "Failed to migrate legacy database file into isolated workspace folder.",
                )
                .with_internal(e.to_string())
            })?;
        }
    }

    let legacy_storage = device_dir.join("storage");
    if legacy_storage.exists() {
        refuse_symlink(&legacy_storage)?;
        let dst_storage = dest_dir.join("storage");
        if !dst_storage.exists() {
            fs::rename(&legacy_storage, &dst_storage).map_err(|e| {
                AppError::new(
                    ErrorCode::DatabaseError,
                    "Failed to migrate legacy storage directory into isolated workspace folder.",
                )
                .with_internal(e.to_string())
            })?;
        }
    }

    let reg = WorkspaceRegistryFile {
        version: 1,
        profiles: vec![WorkspaceRegistryEntry {
            workspace_id: ws_id,
            display_name: if header.owner_name.trim().is_empty() {
                header.workspace_name
            } else {
                header.owner_name
            },
            preset: "OfficeWorker".to_string(),
            last_unlocked_ms: now_ms,
            inactivity_delete_days: DEFAULT_INACTIVITY_DELETE_DAYS,
            auto_delete_enabled: true,
        }],
        removal_notices: Vec::new(),
    };
    save_registry(device_dir, &reg)?;
    Ok(())
}

pub fn load_registry(device_dir: &Path, now_ms: i64) -> AppResult<WorkspaceRegistryFile> {
    maybe_migrate_legacy_workspace(device_dir, now_ms)?;
    let path = registry_path(device_dir);
    refuse_symlink(device_dir)?;
    refuse_symlink(&workspaces_root_dir(device_dir))?;
    refuse_symlink(&path)?;
    if !path.exists() {
        return Ok(WorkspaceRegistryFile::default());
    }
    let raw = fs::read_to_string(&path).map_err(|e| {
        AppError::new(
            ErrorCode::DatabaseError,
            "Could not read device workspace registry.",
        )
        .with_internal(e.to_string())
    })?;
    serde_json::from_str(&raw).map_err(|e| {
        AppError::new(
            ErrorCode::DatabaseError,
            "Device workspace registry file is corrupted.",
        )
        .with_internal(e.to_string())
    })
}

pub fn save_registry(device_dir: &Path, reg: &WorkspaceRegistryFile) -> AppResult<()> {
    ensure_private_dir_0700(device_dir)?;
    ensure_private_dir_0700(&workspaces_root_dir(device_dir))?;
    let bytes = serde_json::to_vec_pretty(reg).map_err(|e| {
        AppError::new(
            ErrorCode::InternalError,
            "Could not serialize workspace registry.",
        )
        .with_internal(e.to_string())
    })?;
    write_private_file_0600(&registry_path(device_dir), &bytes)
}

fn remove_workspace_directory_safely(device_dir: &Path, workspace_id: &str) -> AppResult<()> {
    let ws_dir = safe_workspace_dir(device_dir, workspace_id)?;
    if !ws_dir.exists() {
        return Ok(());
    }
    refuse_symlink(&ws_dir)?;
    for child in [
        PROFILE_VAULT_FILENAME,
        DB_FILENAME,
        "storage",
    ] {
        refuse_symlink(&ws_dir.join(child))?;
    }
    fs::remove_dir_all(&ws_dir).map_err(|e| {
        AppError::new(
            ErrorCode::DatabaseError,
            "Failed to delete workspace directory.",
        )
        .with_internal(e.to_string())
    })?;
    Ok(())
}

/// Runs the startup 90-day (or per-profile configured) inactivity cleanup.
/// Never touches `active_workspace_id` or active profiles below threshold.
pub fn cleanup_expired_workspaces<F: FnMut(&str)>(
    device_dir: &Path,
    now_ms: i64,
    active_workspace_id: Option<&str>,
    mut purge_keyring: F,
) -> AppResult<WorkspaceRegistryFile> {
    let mut reg = load_registry(device_dir, now_ms)?;
    if reg.profiles.is_empty() {
        return Ok(reg);
    }

    let mut survivors = Vec::with_capacity(reg.profiles.len());
    let mut changed = false;

    for entry in reg.profiles.drain(..) {
        let is_active = active_workspace_id.is_some_and(|id| id == entry.workspace_id);
        let expired = !is_active
            && entry.auto_delete_enabled
            && entry.inactivity_delete_days > 0
            && (now_ms - entry.last_unlocked_ms).max(0)
                >= (entry.inactivity_delete_days as i64) * MS_PER_DAY;

        if expired {
            let inactive_days = (now_ms - entry.last_unlocked_ms).max(0) / MS_PER_DAY;
            remove_workspace_directory_safely(device_dir, &entry.workspace_id)?;
            purge_keyring(&entry.workspace_id);
            let notice = ExpiredWorkspaceNotice {
                workspace_id: entry.workspace_id.clone(),
                display_name: entry.display_name.clone(),
                preset: entry.preset.clone(),
                inactive_days,
                policy_days: entry.inactivity_delete_days,
                removed_at_ms: now_ms,
                message: format!(
                    "Profile \"{}\" was automatically deleted after {} days of inactivity ({}-day inactivity auto-delete policy).",
                    entry.display_name, inactive_days, entry.inactivity_delete_days
                ),
            };
            reg.removal_notices.push(notice);
            changed = true;
        } else {
            survivors.push(entry);
        }
    }

    reg.profiles = survivors;
    if changed {
        save_registry(device_dir, &reg)?;
    }
    Ok(reg)
}

/// Permanently deletes a single profile's directory, keyring secrets, and registry entry.
pub fn delete_workspace_profile<F: FnMut(&str)>(
    device_dir: &Path,
    workspace_id: &str,
    now_ms: i64,
    mut purge_keyring: F,
) -> AppResult<WorkspaceRegistryFile> {
    let clean_id = validate_workspace_id(workspace_id)?;
    let mut reg = load_registry(device_dir, now_ms)?;
    let ws_dir = safe_workspace_dir(device_dir, &clean_id)?;
    let in_reg = reg.profiles.iter().any(|p| p.workspace_id == clean_id);
    if !in_reg && !ws_dir.exists() {
        return Err(AppError::new(
            ErrorCode::NotFound,
            "Selected workspace profile was not found on this device.",
        ));
    }
    remove_workspace_directory_safely(device_dir, &clean_id)?;
    purge_keyring(&clean_id);
    reg.profiles.retain(|p| p.workspace_id != clean_id);
    save_registry(device_dir, &reg)?;
    Ok(reg)
}
