use crate::crypto::fs_guard::refuse_symlink;
use daily_check_error::{AppError, AppResult, ErrorCode};
use std::path::{Component, Path, PathBuf};
use url::Url;

/// Allows strictly http:// and https:// URLs without embedded credentials.
pub fn validate_http_https_url(field: &str, raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.len() > 2048 || trimmed.chars().any(|c| c.is_control()) {
        return Err(AppError::new(
            ErrorCode::InvalidUrl,
            format!("Field '{field}' contains an invalid URL."),
        )
        .with_field_hint(field, "Use a valid http:// or https:// web address."));
    }
    let parsed = Url::parse(trimmed).map_err(|_| {
        AppError::new(
            ErrorCode::InvalidUrl,
            format!("Field '{field}' is not a valid URL."),
        )
        .with_field_hint(field, "Include http:// or https:// at the start of the link.")
    })?;

    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AppError::new(
            ErrorCode::InvalidUrl,
            format!("Only http:// and https:// links are allowed for '{field}'."),
        )
        .with_field_hint(field, "Remove schemes like javascript:, file:, or data:."));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::new(
            ErrorCode::InvalidUrl,
            format!("Embedded credentials are not allowed in '{field}'."),
        ));
    }
    if parsed.host_str().is_none() {
        return Err(AppError::new(
            ErrorCode::InvalidUrl,
            format!("Field '{field}' must include a valid domain name."),
        ));
    }
    Ok(parsed.to_string())
}

/// Validates a relative or absolute local file path against traversal (`..`), NUL bytes, and symlinks.
pub fn validate_safe_path(raw: &Path) -> AppResult<PathBuf> {
    let s = raw.to_string_lossy();
    if s.is_empty() || s.contains('\0') {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            "File path is empty or contains invalid characters.",
        ));
    }
    for comp in raw.components() {
        if matches!(comp, Component::ParentDir) {
            return Err(AppError::new(
                ErrorCode::InvalidPath,
                "Parent directory traversal ('..') is not allowed in file paths.",
            ));
        }
    }
    refuse_symlink(raw)?;
    Ok(raw.to_path_buf())
}
