use crate::validators::url_path::validate_http_https_url;
use daily_check_error::{AppError, AppResult, ErrorCode};
use unicode_normalization::UnicodeNormalization;

pub const MAX_EVIDENCE_FILE_BYTES: u64 = 25 * 1024 * 1024; // 25 MiB per file
pub const MAX_STORAGE_ZIP_BYTES: u64 = 500 * 1024 * 1024; // 500 MiB total archive cap
pub const MAX_STORAGE_ZIP_ENTRIES: usize = 2_000;
pub const STORAGE_URI_PREFIX: &str = "storage://";

/// Validates a canonical lowercase UUID string (hex digits + hyphens, 36 chars).
pub fn is_valid_evidence_uuid(id: &str) -> bool {
    if id.len() != 36 {
        return false;
    }
    let bytes = id.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if i == 8 || i == 13 || i == 18 || i == 23 {
            if b != b'-' {
                return false;
            }
        } else if !b.is_ascii_hexdigit() || b.is_ascii_uppercase() {
            return false;
        }
    }
    true
}

/// Parses a `storage://<uuid>` URI and returns `<uuid>`.
pub fn parse_storage_uri(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    let rest = trimmed.strip_prefix(STORAGE_URI_PREFIX)?;
    if is_valid_evidence_uuid(rest) {
        Some(rest)
    } else {
        None
    }
}

/// Allows empty string, a canonical `storage://<uuid>` local evidence reference,
/// OR a strict `http://` / `https://` URL without embedded credentials.
pub fn validate_evidence_ref(field: &str, raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.starts_with(STORAGE_URI_PREFIX) {
        if let Some(id) = parse_storage_uri(trimmed) {
            return Ok(format!("{STORAGE_URI_PREFIX}{id}"));
        }
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            format!("Field '{field}' contains an invalid local evidence reference."),
        )
        .with_field_hint(field, "Attach a file using the Attach File button or enter an https:// URL."));
    }
    validate_http_https_url(field, trimmed)
}

/// Strips directory prefixes, control characters, and NUL bytes; normalizes NFC;
/// returns `(sanitized_display_name, lowercase_extension)`.
pub fn sanitize_display_filename(raw_name: &str) -> AppResult<(String, String)> {
    if raw_name.contains('\0') {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            "File name contains invalid null characters.",
        ));
    }
    let normalized: String = raw_name.nfc().collect();
    let base = normalized
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').to_string();
    if cleaned.is_empty() || cleaned.len() > 180 {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            "File name must be between 1 and 180 safe characters.",
        ));
    }
    let ext = cleaned
        .rsplit_once('.')
        .map(|(_, e)| e.trim().to_ascii_lowercase())
        .unwrap_or_default();
    if ext.is_empty() || !ext.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(AppError::new(
            ErrorCode::UnsupportedFileType,
            "Attached file must have a supported file extension (PDF, DOC, DOCX, PNG, JPG, JPEG, WEBP, TXT, or MD).",
        ));
    }
    Ok((cleaned, ext))
}

/// Validates file size, extension allowlist, and content magic bytes.
/// Returns the canonical MIME type.
pub fn validate_evidence_extension_and_magic(ext: &str, bytes: &[u8]) -> AppResult<&'static str> {
    if bytes.is_empty() {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "Attached file is empty.",
        ));
    }
    if (bytes.len() as u64) > MAX_EVIDENCE_FILE_BYTES {
        return Err(AppError::new(
            ErrorCode::FileTooLarge,
            format!(
                "Attached file exceeds the {} MiB maximum limit.",
                MAX_EVIDENCE_FILE_BYTES / (1024 * 1024)
            ),
        ));
    }

    let normalized_ext = ext.trim().to_ascii_lowercase();
    let mime = match normalized_ext.as_str() {
        "pdf" => {
            if !bytes.starts_with(b"%PDF-") {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    "File extension is .pdf, but file contents do not match a valid PDF header.",
                ));
            }
            "application/pdf"
        }
        "png" => {
            if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    "File extension is .png, but file contents do not match a valid PNG header.",
                ));
            }
            "image/png"
        }
        "jpg" | "jpeg" => {
            if !bytes.starts_with(b"\xFF\xD8\xFF") {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    "File extension is .jpg/.jpeg, but file contents do not match a valid JPEG header.",
                ));
            }
            "image/jpeg"
        }
        "webp" => {
            if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    "File extension is .webp, but file contents do not match a valid WEBP header.",
                ));
            }
            "image/webp"
        }
        "docx" => {
            if !bytes.starts_with(b"PK\x03\x04") {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    "File extension is .docx, but file contents do not match a valid DOCX archive header.",
                ));
            }
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        }
        "doc" => {
            if !bytes.starts_with(b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1") {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    "File extension is .doc, but file contents do not match a valid DOC header.",
                ));
            }
            "application/msword"
        }
        "txt" => {
            if bytes.contains(&0) || std::str::from_utf8(bytes).is_err() {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    "Plaintext (.txt) evidence files must be valid UTF-8 without binary null bytes.",
                ));
            }
            "text/plain"
        }
        "md" => {
            if bytes.contains(&0) || std::str::from_utf8(bytes).is_err() {
                return Err(AppError::new(
                    ErrorCode::UnsupportedFileType,
                    "Markdown (.md) evidence files must be valid UTF-8 without binary null bytes.",
                ));
            }
            "text/markdown"
        }
        _ => {
            return Err(AppError::new(
                ErrorCode::UnsupportedFileType,
                format!("File type '.{normalized_ext}' is not allowed. Supported: PDF, DOC, DOCX, PNG, JPG, JPEG, WEBP, TXT, MD."),
            ));
        }
    };
    Ok(mime)
}

/// Validates a relative path inside a Storage `.zip` archive against Zip-Slip traversal.
/// Permits strictly `manifest.json` or `files/<uuid>.<ext>`.
pub fn validate_zip_entry_rel_path(entry_name: &str) -> AppResult<String> {
    if entry_name.is_empty()
        || entry_name.contains('\0')
        || entry_name.contains('\\')
        || entry_name.contains(':')
        || entry_name.starts_with('/')
    {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            format!("Unsafe archive entry path rejected: '{entry_name}'."),
        ));
    }
    if entry_name == "manifest.json" {
        return Ok(entry_name.to_string());
    }
    let parts: Vec<&str> = entry_name.split('/').collect();
    if parts.len() != 2 || parts[0] != "files" {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            format!("Unexpected archive entry path rejected: '{entry_name}'."),
        ));
    }
    let fname = parts[1];
    if fname.is_empty() || fname == "." || fname == ".." || fname.contains("..") {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            format!("Parent-directory traversal rejected in archive entry '{entry_name}'."),
        ));
    }
    let (stem, ext) = fname.rsplit_once('.').ok_or_else(|| {
        AppError::new(
            ErrorCode::InvalidPath,
            format!("Archive entry '{entry_name}' is missing a valid extension."),
        )
    })?;
    if !is_valid_evidence_uuid(stem) {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            format!("Archive entry '{entry_name}' does not use a safe UUID filename."),
        ));
    }
    let lower_ext = ext.to_ascii_lowercase();
    if !matches!(
        lower_ext.as_str(),
        "pdf" | "doc" | "docx" | "png" | "jpg" | "jpeg" | "webp" | "txt" | "md"
    ) {
        return Err(AppError::new(
            ErrorCode::UnsupportedFileType,
            format!("Archive entry '{entry_name}' has an unsupported extension."),
        ));
    }
    Ok(format!("files/{stem}.{lower_ext}"))
}
