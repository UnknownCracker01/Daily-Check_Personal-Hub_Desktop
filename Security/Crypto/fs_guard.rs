use daily_check_error::{AppError, AppResult, ErrorCode};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

/// Refuses symlinks on any existing path component target.
pub fn refuse_symlink(path: &Path) -> AppResult<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(AppError::new(
                    ErrorCode::SymlinkRefused,
                    "Refusing to access a symbolic link for security reasons.",
                ));
            }
            Ok(())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(AppError::new(
            ErrorCode::InvalidPath,
            "Unable to inspect path permissions.",
        )
        .with_internal(err.to_string())),
    }
}

/// Ensures a directory exists with private 0700 permissions on Unix and is not a symlink.
pub fn ensure_private_dir_0700(dir: &Path) -> AppResult<()> {
    refuse_symlink(dir)?;
    if !dir.exists() {
        fs::create_dir_all(dir).map_err(|e| {
            AppError::new(
                ErrorCode::InvalidPath,
                "Could not create private workspace directory.",
            )
            .with_internal(e.to_string())
        })?;
    }
    refuse_symlink(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|e| {
            AppError::new(
                ErrorCode::InvalidPath,
                "Could not apply private 0700 permissions to workspace directory.",
            )
            .with_internal(e.to_string())
        })?;
    }
    Ok(())
}

/// Atomically writes a file with private 0600 permissions on Unix, refusing symlinks.
pub fn write_private_file_0600(path: &Path, bytes: &[u8]) -> AppResult<()> {
    refuse_symlink(path)?;
    if let Some(parent) = path.parent() {
        ensure_private_dir_0700(parent)?;
    }

    let tmp_name = format!(
        ".{}.tmp-{}",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file"),
        uuid::Uuid::now_v7()
    );
    let tmp_path = path.with_file_name(tmp_name);
    refuse_symlink(&tmp_path)?;

    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }

    let mut file = opts.open(&tmp_path).map_err(|e| {
        AppError::new(
            ErrorCode::DatabaseError,
            "Could not open temporary private file for writing.",
        )
        .with_internal(e.to_string())
    })?;
    file.write_all(bytes).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        AppError::new(ErrorCode::DatabaseError, "Failed to write private file.")
            .with_internal(e.to_string())
    })?;
    file.sync_all().map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        AppError::new(ErrorCode::DatabaseError, "Failed to sync private file.")
            .with_internal(e.to_string())
    })?;
    drop(file);

    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        AppError::new(
            ErrorCode::DatabaseError,
            "Failed to finalize atomic private file write.",
        )
        .with_internal(e.to_string())
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).map_err(|e| {
            AppError::new(
                ErrorCode::InvalidPath,
                "Could not enforce 0600 permissions on file.",
            )
            .with_internal(e.to_string())
        })?;
    }
    Ok(())
}

pub fn enforce_private_file_mode_0600(path: &Path) -> AppResult<()> {
    refuse_symlink(path)?;
    #[cfg(unix)]
    if path.exists() {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).map_err(|e| {
            AppError::new(
                ErrorCode::InvalidPath,
                "Could not enforce 0600 permissions on database file.",
            )
            .with_internal(e.to_string())
        })?;
    }
    Ok(())
}
