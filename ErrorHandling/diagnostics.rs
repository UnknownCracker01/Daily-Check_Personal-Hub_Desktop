use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedactedDiagnosticBundle {
    pub app_name: String,
    pub app_version: String,
    pub os_family: String,
    pub schema_version: u32,
    pub write_freeze_active: bool,
    pub sqlcipher_verified: bool,
    pub redacted_events: Vec<String>,
}

/// Strips home directories, API keys, bearer tokens, session tokens, and long hex/base32 secrets.
pub fn redact_diagnostic_text(input: &str) -> String {
    let mut out = input.to_string();

    // Redact common home directory prefixes
    out = redact_path_prefix(&out, "/home/", "<HOME>");
    out = redact_path_prefix(&out, "/Users/", "<HOME>");
    out = redact_path_prefix(&out, "C:\\Users\\", "<HOME>");

    // Redact known API key prefixes & bearer headers
    for prefix in &["AIza", "sk-ant-", "sk-proj-", "sk-"] {
        out = redact_prefixed_token(&out, prefix, "<REDACTED_KEY>");
    }
    out = redact_bearer(&out);

    // Redact long hex strings (>= 32 chars) and grouped base32 recovery keys
    out = redact_long_hex(&out);
    out = redact_recovery_like(&out);

    out
}

pub fn build_redacted_diagnostic_bundle(
    app_version: &str,
    schema_version: u32,
    write_freeze_active: bool,
    sqlcipher_verified: bool,
    raw_events: &[String],
) -> RedactedDiagnosticBundle {
    RedactedDiagnosticBundle {
        app_name: "Daily Check — Personal Hub (Desktop Edition)".to_string(),
        app_version: app_version.to_string(),
        os_family: std::env::consts::OS.to_string(),
        schema_version,
        write_freeze_active,
        sqlcipher_verified,
        redacted_events: raw_events
            .iter()
            .take(100)
            .map(|e| redact_diagnostic_text(e))
            .collect(),
    }
}

fn redact_path_prefix(input: &str, prefix: &str, replacement: &str) -> String {
    let sep = if prefix.contains('\\') { '\\' } else { '/' };
    let mut result = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(pos) = input[cursor..].find(prefix) {
        let start = cursor + pos;
        result.push_str(&input[cursor..start]);
        result.push_str(replacement);
        let after_prefix = start + prefix.len();
        let rest = &input[after_prefix..];
        let user_end = rest
            .find(|c: char| c == sep || c.is_whitespace() || matches!(c, '"' | '\'' | ':' | ',' | ')' | ']'))
            .unwrap_or(rest.len());
        cursor = after_prefix + user_end;
    }
    result.push_str(&input[cursor..]);
    result
}

fn redact_prefixed_token(input: &str, prefix: &str, replacement: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(pos) = input[cursor..].find(prefix) {
        let start = cursor + pos;
        result.push_str(&input[cursor..start]);
        let after_prefix = start + prefix.len();
        let rest = &input[after_prefix..];
        let token_len = rest
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
            .unwrap_or(rest.len());
        if token_len >= 8 {
            result.push_str(replacement);
            cursor = after_prefix + token_len;
        } else {
            result.push_str(prefix);
            cursor = after_prefix;
        }
    }
    result.push_str(&input[cursor..]);
    result
}

fn redact_bearer(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let needle = "bearer ";
    let mut result = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(pos) = lower[cursor..].find(needle) {
        let start = cursor + pos;
        result.push_str(&input[cursor..start]);
        result.push_str("Bearer <REDACTED_TOKEN>");
        let after = start + needle.len();
        let rest = &input[after..];
        let tok_len = rest
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ')' | ']'))
            .unwrap_or(rest.len());
        cursor = after + tok_len;
    }
    result.push_str(&input[cursor..]);
    result
}

fn redact_long_hex(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_hexdigit() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_hexdigit() {
                i += 1;
            }
            if i - start >= 32 {
                out.push_str("<REDACTED_HEX>");
            } else {
                out.push_str(&input[start..i]);
            }
        } else {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn redact_recovery_like(input: &str) -> String {
    // Matches XXXX-XXXX-XXXX-XXXX... (at least 5 dash-separated 4-char uppercase base32 groups)
    let is_b32 = |b: u8| matches!(b, b'A'..=b'Z' | b'2'..=b'7');
    let mut tokens: Vec<&str> = Vec::new();
    let mut result = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        if is_b32(bytes[i]) {
            let start = i;
            tokens.clear();
            let mut j = i;
            let mut ok = true;
            while ok {
                let gstart = j;
                while j < bytes.len() && is_b32(bytes[j]) {
                    j += 1;
                }
                if j - gstart == 4 {
                    tokens.push(&input[gstart..j]);
                    if j < bytes.len() && bytes[j] == b'-' {
                        j += 1;
                    } else {
                        ok = false;
                    }
                } else {
                    break;
                }
            }
            if tokens.len() >= 5 {
                let end = if j > start && bytes[j - 1] == b'-' {
                    j - 1
                } else {
                    j
                };
                result.push_str("<REDACTED_RECOVERY_KEY>");
                i = end;
                continue;
            }
            result.push_str(&input[start..start + 1]);
            i = start + 1;
        } else {
            let ch = input[i..].chars().next().unwrap();
            result.push(ch);
            i += ch.len_utf8();
        }
    }
    result
}
