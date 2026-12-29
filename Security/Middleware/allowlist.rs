use daily_check_error::{AppError, AppResult, ErrorCode};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OpClass {
    PublicVaultOp,
    AuthenticatedReadOp,
    AuthenticatedMutatingOp,
    /// Backup/Restore operations manage WriteFreezeLease themselves.
    BackupLockOp,
}

pub fn classify_op(op: &str) -> AppResult<OpClass> {
    let cls = match op {
        // Public vault ops
        "vault.status"
        | "vault.create"
        | "vault.unlock"
        | "vault.recover"
        | "vault.delete_profile"
        | "vault.dismiss_notices"
        | "vault.create_and_restore"
        | "vault.inspect_backup"
        | "vault.restore_from_backup"
        | "diagnostics.redacted" => OpClass::PublicVaultOp,

        // Authenticated read ops (allowed during write-freeze)
        "vault.lock"
        | "overview.get"
        | "tasks.list"
        | "tasks.preview_cascade"
        | "skills.list"
        | "rubric.get"
        | "learning.list"
        | "diary.get_by_date"
        | "diary.list"
        | "planners.weekly.get"
        | "planners.monthly.get"
        | "roadmaps.list"
        | "analytics.dashboard"
        | "analytics.reviews.list"
        | "dropdowns.list"
        | "settings.get"
        | "plugins.list"
        | "search.global"
        | "ai.status"
        | "ai.read.preview_payload"
        | "ai.usage.summary"
        | "ai.proposals.list"
        | "backup.inspect"
        | "write_freeze.status"
        | "guide.status"
        | "storage.status"
        | "storage.list"
        | "storage.get_meta"
        | "storage.preview"
        | "storage.resolve_open_path"
        | "roadmaps.export" => OpClass::AuthenticatedReadOp,

        // Backup & Storage archive ops (acquire write-freeze lock internally)
        "backup.export" | "backup.restore" | "storage.export_zip" | "storage.import_zip" => {
            OpClass::BackupLockOp
        }

        // Authenticated mutating ops (blocked while write-freeze active)
        "vault.change_passphrase"
        | "vault.rotate_recovery_key"
        | "tasks.create"
        | "tasks.update"
        | "tasks.duplicate"
        | "tasks.archive"
        | "tasks.delete"
        | "tasks.apply_cascade"
        | "skills.create"
        | "skills.update"
        | "skills.archive"
        | "skills.restore"
        | "skills.delete"
        | "rubric.update_progress"
        | "learning.create"
        | "learning.update"
        | "learning.delete"
        | "diary.upsert"
        | "diary.archive"
        | "diary.delete"
        | "events.create"
        | "events.update"
        | "events.delete"
        | "planners.weekly.upsert"
        | "planners.weekly.delete"
        | "planners.monthly.upsert"
        | "planners.monthly.delete"
        | "roadmaps.create"
        | "roadmaps.update"
        | "roadmaps.activate"
        | "roadmaps.import"
        | "roadmaps.fork"
        | "roadmaps.update_node_mapping"
        | "roadmaps.add_side_quest"
        | "roadmaps.toggle_side_quest"
        | "roadmaps.archive"
        | "roadmaps.delete"
        | "analytics.reviews.freeze"
        | "analytics.reviews.delete"
        | "dropdowns.add"
        | "dropdowns.rename"
        | "dropdowns.reorder"
        | "dropdowns.toggle_active"
        | "dropdowns.merge"
        | "dropdowns.delete"
        | "storage.attach_file"
        | "storage.delete_file"
        | "settings.update"
        | "guide.update"
        | "ai.key.save"
        | "ai.key.remove"
        | "ai.key.test"
        | "ai.read.ask"
        | "ai.modify.propose"
        | "ai.modify.approve"
        | "ai.modify.reject"
        | "ai.modify.undo"
        | "plugins.install"
        | "plugins.set_grants"
        | "plugins.revoke"
        | "plugins.delete"
        | "plugins.run" => OpClass::AuthenticatedMutatingOp,

        _ => {
            return Err(AppError::new(
                ErrorCode::ForbiddenOperation,
                format!("Operation '{op}' is not in the allowed IPC operation list."),
            ));
        }
    };
    Ok(cls)
}
