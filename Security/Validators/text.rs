use daily_check_error::{AppError, AppResult, ErrorCode};
use unicode_normalization::UnicodeNormalization;

/// Checks if a character is a dangerous bidi override or control char (excluding tab/lf/cr).
fn is_forbidden_char(c: char) -> bool {
    if c == '\0' {
        return true;
    }
    if c.is_control() && !matches!(c, '\n' | '\r' | '\t') {
        return true;
    }
    matches!(
        c,
        '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200E}' | '\u{200F}'
    )
}

/// Normalizes text to NFC, rejects NUL/control/bidi override characters, and checks length bounds.
pub fn validate_text(field: &str, input: &str, max_chars: usize, required: bool) -> AppResult<String> {
    if input.chars().any(is_forbidden_char) {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            format!("Field '{field}' contains invalid control or bidirectional override characters."),
        )
        .with_field_hint(field, "Remove hidden control characters and try again."));
    }

    let normalized: String = input.trim().nfc().collect();
    if required && normalized.is_empty() {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            format!("Field '{field}' cannot be empty."),
        )
        .with_field_hint(field, "Please enter a value."));
    }
    if normalized.chars().count() > max_chars {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            format!("Field '{field}' exceeds maximum length of {max_chars} characters."),
        )
        .with_field_hint(field, format!("Shorten this to {max_chars} characters or fewer.")));
    }
    Ok(normalized)
}

/// Validates Markdown content against active script/HTML/javascript: injection payloads.
pub fn validate_safe_markdown(field: &str, input: &str, max_chars: usize) -> AppResult<String> {
    let normalized = validate_text(field, input, max_chars, false)?;
    let lower = normalized.to_ascii_lowercase();
    const FORBIDDEN: &[&str] = &[
        "<script",
        "</script",
        "<iframe",
        "<object",
        "<embed",
        "javascript:",
        "vbscript:",
        "data:text/html",
        "onerror=",
        "onload=",
        "onclick=",
        "onmouseover=",
    ];
    for pattern in FORBIDDEN {
        if lower.contains(pattern) {
            return Err(AppError::new(
                ErrorCode::UnsafeMarkdown,
                format!("Field '{field}' contains disallowed active markup ('{pattern}')."),
            )
            .with_field_hint(field, "Use plain Markdown without active HTML or script links."));
        }
    }
    Ok(normalized)
}
