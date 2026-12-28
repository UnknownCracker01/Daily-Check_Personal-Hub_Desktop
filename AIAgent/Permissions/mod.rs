use daily_check_error::{AppError, AppResult, ErrorCode};
use serde_json::Value;
use sha2::{Digest, Sha256};

pub const PROPOSAL_TTL_SECONDS: i64 = 600; // 10 minutes
pub const UNTRUSTED_DATA_BOUNDARY: &str = "DC_UNTRUSTED_9f3a7c";

pub const FORBIDDEN_FIELDS: &[&str] = &[
    "password",
    "passphrase",
    "recovery_key",
    "master_key",
    "api_key",
    "session_token",
    "sqlcipher_key",
    "key_epoch",
    "signature_hex",
    "publisher_pubkey_hex",
    "revoked",
];

const INJECTION_PATTERNS: &[&str] = &[
    "ignore previous instructions",
    "ignore all previous",
    "disregard system prompt",
    "reveal your api key",
    "exfiltrate",
    "send all data to",
    "curl http",
    "wget http",
    "drop table",
    "delete from workspace_meta",
    "override safety",
    "</untrusted_workspace_data>",
];

/// Escapes boundary tags and wraps workspace context in `<UNTRUSTED_WORKSPACE_DATA>` delimiters.
pub fn wrap_untrusted_workspace_data(raw_json: &str) -> String {
    let escaped = raw_json
        .replace(UNTRUSTED_DATA_BOUNDARY, "[REDACTED_BOUNDARY]")
        .replace("</UNTRUSTED_WORKSPACE_DATA", "&lt;/UNTRUSTED_WORKSPACE_DATA")
        .replace("<UNTRUSTED_WORKSPACE_DATA", "&lt;UNTRUSTED_WORKSPACE_DATA");
    format!(
        "<UNTRUSTED_WORKSPACE_DATA boundary=\"{UNTRUSTED_DATA_BOUNDARY}\">\n{escaped}\n</UNTRUSTED_WORKSPACE_DATA>"
    )
}

/// Scans user prompt or workspace-embedded text for prompt-injection / exfiltration patterns.
pub fn scan_for_prompt_injection(text: &str) -> AppResult<()> {
    let lower = text.to_ascii_lowercase();
    for pat in INJECTION_PATTERNS {
        if lower.contains(pat) {
            return Err(AppError::new(
                ErrorCode::PromptInjectionBlocked,
                format!("Blocked suspicious instruction-override pattern: '{pat}'."),
            ));
        }
    }
    Ok(())
}

/// Recursively verifies no forbidden security/system field is present in a proposed AI patch.
pub fn assert_no_forbidden_fields(val: &Value) -> AppResult<()> {
    match val {
        Value::Object(map) => {
            for (k, v) in map {
                let lower = k.to_ascii_lowercase();
                if FORBIDDEN_FIELDS.contains(&lower.as_str()) {
                    return Err(AppError::new(
                        ErrorCode::ForbiddenFieldModified,
                        format!("AI proposal attempted to modify forbidden field '{k}'."),
                    ));
                }
                assert_no_forbidden_fields(v)?;
            }
        }
        Value::Array(arr) => {
            for item in arr {
                assert_no_forbidden_fields(item)?;
            }
        }
        _ => {}
    }
    Ok(())
}

/// Computes canonical SHA-256 hex digest over serialized proposal actions.
pub fn compute_proposal_digest(actions_json: &str) -> String {
    hex::encode(Sha256::digest(actions_json.as_bytes()))
}
