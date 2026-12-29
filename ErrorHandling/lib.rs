use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use thiserror::Error;

pub mod diagnostics;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    // Vault & Auth
    VaultNotInitialized,
    VaultAlreadyInitialized,
    VaultLocked,
    InvalidPassphrase,
    WeakPassphrase,
    InvalidRecoveryKey,
    UnlockThrottled,
    UnauthorizedSession,
    ForbiddenOperation,
    InvalidOrigin,
    FrameTooLarge,
    WriteFreezeActive,

    // Validation & Schema
    ValidationFailed,
    JsonDepthExceeded,
    DuplicateJsonKey,
    JsonSizeExceeded,
    SchemaValidationFailed,
    InvalidUrl,
    InvalidPath,
    SymlinkRefused,
    FileTooLarge,
    UnsupportedFileType,
    StorageIntegrityFailed,
    UnsafeMarkdown,
    MigrationConfirmationRequired,
    UnsupportedSchemaVersion,

    // Database & Backup
    DatabaseError,
    EncryptionError,
    CipherUnavailable,
    BackupTampered,
    BackupConfirmationRequired,
    NotFound,
    Conflict,
    CycleDetected,
    UndoUnavailable,

    // Keyring & AI
    KeyringUnavailable,
    KeyringTimeout,
    AiKeyMissing,
    AiInvalidKey,
    AiQuotaExceeded,
    AiModelNotFound,
    AiNetworkUnavailable,
    AiProviderError,
    AiHostBlocked,
    PromptInjectionBlocked,
    ForbiddenFieldModified,
    ProposalExpired,
    ProposalDigestMismatch,
    RevisionConflict,

    // Plugins
    PluginSignatureInvalid,
    PluginPublisherRevoked,
    PluginPermissionDenied,
    PluginTimeout,
    PluginMemoryExceeded,
    PluginExecutionError,

    // Generic
    InternalError,
}

impl ErrorCode {
    pub fn as_str(&self) -> &'static str {
        match self {
            ErrorCode::VaultNotInitialized => "VAULT_NOT_INITIALIZED",
            ErrorCode::VaultAlreadyInitialized => "VAULT_ALREADY_INITIALIZED",
            ErrorCode::VaultLocked => "VAULT_LOCKED",
            ErrorCode::InvalidPassphrase => "INVALID_PASSPHRASE",
            ErrorCode::WeakPassphrase => "WEAK_PASSPHRASE",
            ErrorCode::InvalidRecoveryKey => "INVALID_RECOVERY_KEY",
            ErrorCode::UnlockThrottled => "UNLOCK_THROTTLED",
            ErrorCode::UnauthorizedSession => "UNAUTHORIZED_SESSION",
            ErrorCode::ForbiddenOperation => "FORBIDDEN_OPERATION",
            ErrorCode::InvalidOrigin => "INVALID_ORIGIN",
            ErrorCode::FrameTooLarge => "FRAME_TOO_LARGE",
            ErrorCode::WriteFreezeActive => "WRITE_FREEZE_ACTIVE",
            ErrorCode::ValidationFailed => "VALIDATION_FAILED",
            ErrorCode::JsonDepthExceeded => "JSON_DEPTH_EXCEEDED",
            ErrorCode::DuplicateJsonKey => "DUPLICATE_JSON_KEY",
            ErrorCode::JsonSizeExceeded => "JSON_SIZE_EXCEEDED",
            ErrorCode::SchemaValidationFailed => "SCHEMA_VALIDATION_FAILED",
            ErrorCode::InvalidUrl => "INVALID_URL",
            ErrorCode::InvalidPath => "INVALID_PATH",
            ErrorCode::SymlinkRefused => "SYMLINK_REFUSED",
            ErrorCode::FileTooLarge => "FILE_TOO_LARGE",
            ErrorCode::UnsupportedFileType => "UNSUPPORTED_FILE_TYPE",
            ErrorCode::StorageIntegrityFailed => "STORAGE_INTEGRITY_FAILED",
            ErrorCode::UnsafeMarkdown => "UNSAFE_MARKDOWN",
            ErrorCode::MigrationConfirmationRequired => "MIGRATION_CONFIRMATION_REQUIRED",
            ErrorCode::UnsupportedSchemaVersion => "UNSUPPORTED_SCHEMA_VERSION",
            ErrorCode::DatabaseError => "DATABASE_ERROR",
            ErrorCode::EncryptionError => "ENCRYPTION_ERROR",
            ErrorCode::CipherUnavailable => "CIPHER_UNAVAILABLE",
            ErrorCode::BackupTampered => "BACKUP_TAMPERED",
            ErrorCode::BackupConfirmationRequired => "BACKUP_CONFIRMATION_REQUIRED",
            ErrorCode::NotFound => "NOT_FOUND",
            ErrorCode::Conflict => "CONFLICT",
            ErrorCode::CycleDetected => "CYCLE_DETECTED",
            ErrorCode::UndoUnavailable => "UNDO_UNAVAILABLE",
            ErrorCode::KeyringUnavailable => "KEYRING_UNAVAILABLE",
            ErrorCode::KeyringTimeout => "KEYRING_TIMEOUT",
            ErrorCode::AiKeyMissing => "AI_KEY_MISSING",
            ErrorCode::AiInvalidKey => "AI_INVALID_KEY",
            ErrorCode::AiQuotaExceeded => "AI_QUOTA_EXCEEDED",
            ErrorCode::AiModelNotFound => "AI_MODEL_NOT_FOUND",
            ErrorCode::AiNetworkUnavailable => "AI_NETWORK_UNAVAILABLE",
            ErrorCode::AiProviderError => "AI_PROVIDER_ERROR",
            ErrorCode::AiHostBlocked => "AI_HOST_BLOCKED",
            ErrorCode::PromptInjectionBlocked => "PROMPT_INJECTION_BLOCKED",
            ErrorCode::ForbiddenFieldModified => "FORBIDDEN_FIELD_MODIFIED",
            ErrorCode::ProposalExpired => "PROPOSAL_EXPIRED",
            ErrorCode::ProposalDigestMismatch => "PROPOSAL_DIGEST_MISMATCH",
            ErrorCode::RevisionConflict => "REVISION_CONFLICT",
            ErrorCode::PluginSignatureInvalid => "PLUGIN_SIGNATURE_INVALID",
            ErrorCode::PluginPublisherRevoked => "PLUGIN_PUBLISHER_REVOKED",
            ErrorCode::PluginPermissionDenied => "PLUGIN_PERMISSION_DENIED",
            ErrorCode::PluginTimeout => "PLUGIN_TIMEOUT",
            ErrorCode::PluginMemoryExceeded => "PLUGIN_MEMORY_EXCEEDED",
            ErrorCode::PluginExecutionError => "PLUGIN_EXECUTION_ERROR",
            ErrorCode::InternalError => "INTERNAL_ERROR",
        }
    }

    pub fn default_remediation(&self) -> &'static str {
        match self {
            ErrorCode::VaultNotInitialized => "Create a new encrypted workspace or restore from a backup file.",
            ErrorCode::VaultAlreadyInitialized => "Unlock your existing workspace instead of creating a new one.",
            ErrorCode::VaultLocked => "Enter your workspace passphrase to unlock and continue.",
            ErrorCode::InvalidPassphrase => "Check your passphrase (caps lock, spacing) or use your Recovery Key.",
            ErrorCode::WeakPassphrase => "Choose a passphrase that is at least 12 characters long.",
            ErrorCode::InvalidRecoveryKey => "Verify all Base32 groups and checksum characters from your offline recovery copy.",
            ErrorCode::UnlockThrottled => "Wait for the cooldown timer to finish before trying again.",
            ErrorCode::UnauthorizedSession => "Your session was cleared or rotated. Please unlock your workspace again.",
            ErrorCode::ForbiddenOperation => "This action is not permitted in the current workspace mode.",
            ErrorCode::InvalidOrigin => "Requests are accepted only from the trusted desktop application window.",
            ErrorCode::FrameTooLarge => "Reduce the payload or split large imports into smaller chunks.",
            ErrorCode::WriteFreezeActive => "A backup or restore is in progress. Editing will resume automatically when it completes.",
            ErrorCode::ValidationFailed => "Review the highlighted fields and correct the invalid values.",
            ErrorCode::JsonDepthExceeded => "The JSON file is nested too deeply (maximum 32 levels).",
            ErrorCode::DuplicateJsonKey => "The JSON file contains duplicate keys and cannot be safely imported.",
            ErrorCode::JsonSizeExceeded => "The file exceeds the maximum allowed import size.",
            ErrorCode::SchemaValidationFailed => "Ensure the imported JSON matches the workspace backup schema.",
            ErrorCode::InvalidUrl => "Only valid http:// or https:// links without embedded passwords are allowed.",
            ErrorCode::InvalidPath => "Choose a standard local file path without parent-directory traversal.",
            ErrorCode::SymlinkRefused => "Symbolic links are blocked for security. Select the actual file or folder.",
            ErrorCode::FileTooLarge => "Choose a file under the 25 MiB per-file evidence limit (or 500 MiB archive cap).",
            ErrorCode::UnsupportedFileType => "Attach only allowlisted files: PDF, DOC, DOCX, PNG, JPG, JPEG, WEBP, TXT, or MD.",
            ErrorCode::StorageIntegrityFailed => "An attached evidence file failed its SHA-256 or CRC-32 integrity check or is missing. Restore the paired Storage .zip backup.",
            ErrorCode::UnsafeMarkdown => "Remove active HTML/script tags or javascript: links from the Markdown text.",
            ErrorCode::MigrationConfirmationRequired => "Review the schema migration preview and confirm before restoring.",
            ErrorCode::UnsupportedSchemaVersion => "Export a compatible JSON backup from a supported version of Daily Check.",
            ErrorCode::DatabaseError => "Try again. If the problem persists, export a diagnostic report and run a health check.",
            ErrorCode::EncryptionError => "Verify your passphrase, recovery key, or backup integrity.",
            ErrorCode::CipherUnavailable => "The SQLCipher encryption engine could not be confirmed. Restart the app.",
            ErrorCode::BackupTampered => "The backup failed authentication and appears modified or corrupted.",
            ErrorCode::BackupConfirmationRequired => "Confirm the backup or restore prompt before continuing.",
            ErrorCode::NotFound => "Refresh the view — the requested item may have been archived or removed.",
            ErrorCode::Conflict => "Another change conflicts with this record. Refresh and try again.",
            ErrorCode::CycleDetected => "Remove the circular dependency link so tasks and roadmap nodes form an acyclic graph.",
            ErrorCode::UndoUnavailable => "No undo snapshot is available for this action.",
            ErrorCode::KeyringUnavailable => "Your OS keychain is locked or unavailable. Unlock it and try again.",
            ErrorCode::KeyringTimeout => "The OS keychain did not respond in time. Restart your session keyring and retry.",
            ErrorCode::AiKeyMissing => "Add your provider API key in AI Agent settings before making a request.",
            ErrorCode::AiInvalidKey => "Double-check that your API key is copied completely, active, and has API access enabled. Note: ChatGPT Plus/Pro, Gemini Pro, and Claude Pro subscriptions are separate from developer API billing.",
            ErrorCode::AiQuotaExceeded => "Your API account has no remaining credits or hit a rate limit. Add prepaid API credits or check usage limits — consumer Plus/Pro/Claude Pro subscriptions do not cover API billing.",
            ErrorCode::AiModelNotFound => "The selected model was not found or has been retired by the provider. Pick or enter a valid, non-retired model ID in the Keys tab.",
            ErrorCode::AiNetworkUnavailable => "Check your active internet connection, firewall, or proxy settings and retry. BYOK AI requests require HTTPS access to the provider.",
            ErrorCode::AiProviderError => "Verify your API key, model name, quota, and network connectivity.",
            ErrorCode::AiHostBlocked => "Outbound AI traffic is strictly limited to official Gemini, OpenAI, and Anthropic hosts.",
            ErrorCode::PromptInjectionBlocked => "Suspicious instruction-override text was detected in workspace data and blocked.",
            ErrorCode::ForbiddenFieldModified => "The AI proposal attempted to touch a protected system field and was rejected.",
            ErrorCode::ProposalExpired => "Proposals expire after 10 minutes. Generate a fresh proposal to review.",
            ErrorCode::ProposalDigestMismatch => "The proposal content no longer matches its approved digest. Regenerate it.",
            ErrorCode::RevisionConflict => "The item changed after this proposal was created. Refresh and regenerate.",
            ErrorCode::PluginSignatureInvalid => "Do not install untrusted plugins. The Ed25519 signature check failed.",
            ErrorCode::PluginPublisherRevoked => "This plugin publisher key has been revoked and cannot run.",
            ErrorCode::PluginPermissionDenied => "Grant the required permission in Plugins settings before running this plugin.",
            ErrorCode::PluginTimeout => "The plugin exceeded its 2-second execution limit and was terminated.",
            ErrorCode::PluginMemoryExceeded => "The plugin exceeded its 32 MiB memory or fuel limit and was stopped.",
            ErrorCode::PluginExecutionError => "Check the plugin input and version compatibility.",
            ErrorCode::InternalError => "An unexpected error occurred. Copy the redacted diagnostics if it repeats.",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserErrorPayload {
    pub code: ErrorCode,
    pub message: String,
    pub remediation: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub field_hints: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<u64>,
}

#[derive(Debug, Clone, Error)]
#[error("[{code:?}] {user_message}")]
pub struct AppError {
    pub code: ErrorCode,
    pub user_message: String,
    pub remediation: String,
    pub field_hints: BTreeMap<String, String>,
    pub retry_after_seconds: Option<u64>,
    pub internal_detail: Option<String>,
}

impl AppError {
    pub fn new(code: ErrorCode, user_message: impl Into<String>) -> Self {
        Self {
            code,
            user_message: user_message.into(),
            remediation: code.default_remediation().to_string(),
            field_hints: BTreeMap::new(),
            retry_after_seconds: None,
            internal_detail: None,
        }
    }

    pub fn with_remediation(mut self, remediation: impl Into<String>) -> Self {
        self.remediation = remediation.into();
        self
    }

    pub fn with_field_hint(
        mut self,
        field: impl Into<String>,
        hint: impl Into<String>,
    ) -> Self {
        self.field_hints.insert(field.into(), hint.into());
        self
    }

    pub fn with_retry_after(mut self, seconds: u64) -> Self {
        self.retry_after_seconds = Some(seconds);
        self
    }

    pub fn with_internal(mut self, detail: impl Into<String>) -> Self {
        self.internal_detail = Some(detail.into());
        self
    }

    /// Converts to a safe user-facing payload with zero internal path or SQL leakage.
    pub fn to_user_payload(&self) -> UserErrorPayload {
        UserErrorPayload {
            code: self.code,
            message: diagnostics::redact_diagnostic_text(&self.user_message),
            remediation: diagnostics::redact_diagnostic_text(&self.remediation),
            field_hints: self
                .field_hints
                .iter()
                .map(|(k, v)| (k.clone(), diagnostics::redact_diagnostic_text(v)))
                .collect(),
            retry_after_seconds: self.retry_after_seconds,
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;

/// Maps provider HTTP error statuses (401/403, 402/429, 404, etc.) into clear plain-English guidance.
pub fn map_ai_http_error(
    provider_label: &str,
    model: &str,
    status: u16,
    raw_detail: Option<&str>,
) -> AppError {
    let scrubbed = raw_detail
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(diagnostics::redact_diagnostic_text);

    match status {
        401 | 403 => AppError::new(
            ErrorCode::AiInvalidKey,
            format!(
                "{provider_label} rejected your API key (HTTP {status}). Please verify the key is valid and has API access."
            ),
        )
        .with_remediation(
            "Check for typos or revoked keys in your provider console. Reminder: ChatGPT Plus/Pro, Gemini Pro, and Claude Pro subscriptions are separate from API keys — developer API billing must be enabled separately.",
        )
        .with_internal(scrubbed.unwrap_or_default()),

        429 | 402 => AppError::new(
            ErrorCode::AiQuotaExceeded,
            format!(
                "{provider_label} reports no remaining API credits, quota exceeded, or rate limit reached (HTTP {status})."
            ),
        )
        .with_remediation(
            "Check your prepaid API balance and rate limits in your provider billing dashboard. Consumer subscriptions (ChatGPT Plus/Pro, Gemini Pro, Claude Pro) do not include API credits.",
        )
        .with_internal(scrubbed.unwrap_or_default()),

        404 => AppError::new(
            ErrorCode::AiModelNotFound,
            format!(
                "{provider_label} could not find model '{model}' (HTTP 404). It may be retired, misspelled, or unavailable for your key."
            ),
        )
        .with_remediation(
            "Open the Keys tab and select or enter an active, non-retired model ID from your provider's current model list (or update Settings/ai_providers.json).",
        )
        .with_internal(scrubbed.unwrap_or_default()),

        _ => {
            let suffix = scrubbed
                .as_deref()
                .map(|d| format!(": {d}"))
                .unwrap_or_else(|| ".".to_string());
            AppError::new(
                ErrorCode::AiProviderError,
                format!("{provider_label} returned HTTP {status}{suffix}"),
            )
        }
    }
}

/// Maps offline, DNS, TLS, or timeout failures into clear plain-English guidance.
pub fn map_ai_network_error(
    provider_label: &str,
    is_timeout: bool,
    internal_detail: impl Into<String>,
) -> AppError {
    let msg = if is_timeout {
        format!(
            "Connection to {provider_label} timed out. Please check your internet connection and try again."
        )
    } else {
        format!(
            "Unable to reach {provider_label} over HTTPS. You appear to be offline or the network blocked the request."
        )
    };
    AppError::new(ErrorCode::AiNetworkUnavailable, msg)
        .with_remediation(
            "BYOK AI requests require an active internet connection and HTTPS access to the official provider endpoint. All other Daily Check features continue working 100% offline.",
        )
        .with_internal(internal_detail)
}
