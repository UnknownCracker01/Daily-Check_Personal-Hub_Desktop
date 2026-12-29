use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::keyring::{mask_api_key, KeyringBackend, MaskedKeyStatus};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use url::Url;
use zeroize::Zeroizing;

pub const ALLOWED_AI_HOSTS: &[&str] = &[
    "generativelanguage.googleapis.com",
    "api.openai.com",
    "api.anthropic.com",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AiProvider {
    Gemini,
    Openai,
    Anthropic,
}

impl AiProvider {
    pub fn as_str(&self) -> &'static str {
        match self {
            AiProvider::Gemini => "gemini",
            AiProvider::Openai => "openai",
            AiProvider::Anthropic => "anthropic",
        }
    }

    pub fn keyring_account(&self) -> &'static str {
        match self {
            AiProvider::Gemini => "byok-gemini",
            AiProvider::Openai => "byok-openai",
            AiProvider::Anthropic => "byok-anthropic",
        }
    }

    /// Per-workspace OS Keychain account key (`byok:<workspace_id>:<provider>`).
    pub fn keyring_account_for_workspace(&self, workspace_id: &str) -> String {
        format!("byok:{}:{}", workspace_id.trim(), self.as_str())
    }

    pub fn default_model(&self) -> &'static str {
        match self {
            AiProvider::Gemini => "gemini-2.0-flash",
            AiProvider::Openai => "gpt-4o-mini",
            AiProvider::Anthropic => "claude-3-5-sonnet-latest",
        }
    }

    pub fn estimate_cost_micro_usd(&self, input_tokens: i64, output_tokens: i64) -> i64 {
        let (in_per_m, out_per_m) = match self {
            AiProvider::Gemini => (100_000i64, 400_000i64),
            AiProvider::Openai => (150_000i64, 600_000i64),
            AiProvider::Anthropic => (3_000_000i64, 15_000_000i64),
        };
        let in_cost = (input_tokens.max(0) * in_per_m) / 1_000_000;
        let out_cost = (output_tokens.max(0) * out_per_m) / 1_000_000;
        in_cost + out_cost
    }
}

pub fn validate_ai_endpoint_url(raw_url: &str) -> AppResult<Url> {
    let parsed = Url::parse(raw_url).map_err(|_| {
        AppError::new(ErrorCode::AiHostBlocked, "Invalid AI provider endpoint URL.")
    })?;
    if parsed.scheme() != "https" {
        return Err(AppError::new(
            ErrorCode::AiHostBlocked,
            "AI provider requests must strictly use HTTPS.",
        ));
    }
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if !ALLOWED_AI_HOSTS.contains(&host.as_str()) {
        return Err(AppError::new(
            ErrorCode::AiHostBlocked,
            format!("Host '{host}' is not in the allowlisted AI provider domains."),
        ));
    }
    Ok(parsed)
}

#[derive(Debug, Clone)]
pub struct ProviderHttpRequest {
    pub url: String,
    pub headers: Vec<(String, Zeroizing<String>)>,
    pub body: Value,
}

#[derive(Debug, Clone)]
pub struct ProviderHttpResponse {
    pub status: u16,
    pub body_json: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderCompletion {
    pub text: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub model: String,
}

pub trait HttpTransport: Send + Sync {
    fn post_json(&self, req: ProviderHttpRequest) -> impl std::future::Future<Output = AppResult<ProviderHttpResponse>> + Send;
}

/// Hardened HTTPS-only transport: no redirects, strict timeout, 2 MiB response cap, host allowlist.
pub struct ReqwestHttpsTransport {
    client: reqwest::Client,
}

impl ReqwestHttpsTransport {
    pub fn new() -> AppResult<Self> {
        let client = reqwest::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(45))
            .build()
            .map_err(|e| {
                AppError::new(ErrorCode::AiProviderError, "Could not initialize HTTPS client.")
                    .with_internal(e.to_string())
            })?;
        Ok(Self { client })
    }
}

impl HttpTransport for ReqwestHttpsTransport {
    async fn post_json(&self, req: ProviderHttpRequest) -> AppResult<ProviderHttpResponse> {
        let url = validate_ai_endpoint_url(&req.url)?;
        let mut builder = self.client.post(url).json(&req.body);
        for (k, v) in req.headers {
            builder = builder.header(k, v.as_str());
        }
        let resp = builder.send().await.map_err(|e| {
            AppError::new(
                ErrorCode::AiProviderError,
                "Failed to reach AI provider over HTTPS.",
            )
            .with_internal(e.to_string())
        })?;
        let status = resp.status().as_u16();
        let bytes = resp.bytes().await.map_err(|e| {
            AppError::new(ErrorCode::AiProviderError, "Failed to read AI provider response.")
                .with_internal(e.to_string())
        })?;
        if bytes.len() > 2 * 1024 * 1024 {
            return Err(AppError::new(
                ErrorCode::FrameTooLarge,
                "AI provider response exceeded 2 MiB safety limit.",
            ));
        }
        let body_json: Value = serde_json::from_slice(&bytes).unwrap_or_else(|_| json!({}));
        Ok(ProviderHttpResponse { status, body_json })
    }
}

/// Deterministic mock transport for offline automated tests.
#[derive(Clone, Default)]
pub struct MockProviderTransport {
    next_response: Arc<Mutex<Option<ProviderHttpResponse>>>,
    pub last_url: Arc<Mutex<Option<String>>>,
}

impl MockProviderTransport {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_response(&self, status: u16, body_json: Value) {
        if let Ok(mut g) = self.next_response.lock() {
            *g = Some(ProviderHttpResponse { status, body_json });
        }
    }
}

impl HttpTransport for MockProviderTransport {
    async fn post_json(&self, req: ProviderHttpRequest) -> AppResult<ProviderHttpResponse> {
        validate_ai_endpoint_url(&req.url)?;
        if let Ok(mut u) = self.last_url.lock() {
            *u = Some(req.url.clone());
        }
        if let Ok(g) = self.next_response.lock() {
            if let Some(r) = g.clone() {
                return Ok(r);
            }
        }
        Ok(ProviderHttpResponse {
            status: 200,
            body_json: json!({
                "candidates": [{ "content": { "parts": [{ "text": "Mock Gemini response" }] } }],
                "choices": [{ "message": { "content": "Mock OpenAI response" } }],
                "content": [{ "text": "Mock Anthropic response" }],
                "usage": { "prompt_tokens": 120, "completion_tokens": 45, "input_tokens": 120, "output_tokens": 45 },
                "usageMetadata": { "promptTokenCount": 120, "candidatesTokenCount": 45 }
            }),
        })
    }
}

pub fn save_provider_key(
    keyring: &dyn KeyringBackend,
    workspace_id: &str,
    provider: AiProvider,
    raw_key: &str,
) -> AppResult<MaskedKeyStatus> {
    let trimmed = Zeroizing::new(raw_key.trim().to_string());
    if trimmed.len() < 8 {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "API key appears too short to be valid.",
        ));
    }
    let account = provider.keyring_account_for_workspace(workspace_id);
    keyring.set_secret(&account, &trimmed)?;
    Ok(MaskedKeyStatus {
        provider: provider.as_str().to_string(),
        configured: true,
        masked_id: Some(mask_api_key(&trimmed)),
    })
}

pub fn remove_provider_key(
    keyring: &dyn KeyringBackend,
    workspace_id: &str,
    provider: AiProvider,
) -> AppResult<()> {
    let account = provider.keyring_account_for_workspace(workspace_id);
    keyring.delete_secret(&account)
}

/// Best-effort deletion of all BYOK provider keys belonging to a workspace profile.
pub fn purge_workspace_provider_keys(keyring: &dyn KeyringBackend, workspace_id: &str) {
    for provider in [AiProvider::Gemini, AiProvider::Openai, AiProvider::Anthropic] {
        let account = provider.keyring_account_for_workspace(workspace_id);
        let _ = keyring.delete_secret(&account);
    }
}

pub fn list_provider_statuses(
    keyring: &dyn KeyringBackend,
    workspace_id: &str,
) -> AppResult<Vec<MaskedKeyStatus>> {
    let mut out = Vec::new();
    for provider in [AiProvider::Gemini, AiProvider::Openai, AiProvider::Anthropic] {
        let account = provider.keyring_account_for_workspace(workspace_id);
        match keyring.get_secret(&account) {
            Ok(Some(secret)) => out.push(MaskedKeyStatus {
                provider: provider.as_str().to_string(),
                configured: true,
                masked_id: Some(mask_api_key(&secret)),
            }),
            Ok(None) => out.push(MaskedKeyStatus {
                provider: provider.as_str().to_string(),
                configured: false,
                masked_id: None,
            }),
            Err(e) => return Err(e),
        }
    }
    Ok(out)
}

pub async fn call_provider<T: HttpTransport>(
    transport: &T,
    keyring: &dyn KeyringBackend,
    workspace_id: &str,
    provider: AiProvider,
    model_override: Option<&str>,
    system_prompt: &str,
    user_prompt: &str,
) -> AppResult<ProviderCompletion> {
    let account = provider.keyring_account_for_workspace(workspace_id);
    let api_key = keyring
        .get_secret(&account)?
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::AiKeyMissing,
                format!("No API key saved for provider '{}'.", provider.as_str()),
            )
        })?;
    let model = model_override
        .filter(|m| !m.trim().is_empty())
        .unwrap_or_else(|| provider.default_model())
        .to_string();

    let req = match provider {
        AiProvider::Gemini => ProviderHttpRequest {
            url: format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            ),
            headers: vec![("x-goog-api-key".to_string(), api_key)],
            body: json!({
                "system_instruction": { "parts": [{ "text": system_prompt }] },
                "contents": [{ "role": "user", "parts": [{ "text": user_prompt }] }]
            }),
        },
        AiProvider::Openai => ProviderHttpRequest {
            url: "https://api.openai.com/v1/chat/completions".to_string(),
            headers: vec![(
                "Authorization".to_string(),
                Zeroizing::new(format!("Bearer {}", api_key.as_str())),
            )],
            body: json!({
                "model": model,
                "messages": [
                    { "role": "system", "content": system_prompt },
                    { "role": "user", "content": user_prompt }
                ]
            }),
        },
        AiProvider::Anthropic => ProviderHttpRequest {
            url: "https://api.anthropic.com/v1/messages".to_string(),
            headers: vec![
                ("x-api-key".to_string(), api_key),
                ("anthropic-version".to_string(), Zeroizing::new("2023-06-01".to_string())),
            ],
            body: json!({
                "model": model,
                "max_tokens": 2048,
                "system": system_prompt,
                "messages": [{ "role": "user", "content": user_prompt }]
            }),
        },
    };

    let resp = transport.post_json(req).await?;
    if resp.status < 200 || resp.status >= 300 {
        let msg = resp
            .body_json
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .unwrap_or("Provider returned an error response.");
        return Err(AppError::new(
            ErrorCode::AiProviderError,
            format!("{} HTTP {}: {}", provider.as_str(), resp.status, msg),
        ));
    }

    let (text, input_tokens, output_tokens) = match provider {
        AiProvider::Gemini => {
            let t = resp
                .body_json
                .pointer("/candidates/0/content/parts/0/text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let it = resp
                .body_json
                .pointer("/usageMetadata/promptTokenCount")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            let ot = resp
                .body_json
                .pointer("/usageMetadata/candidatesTokenCount")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            (t, it, ot)
        }
        AiProvider::Openai => {
            let t = resp
                .body_json
                .pointer("/choices/0/message/content")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let it = resp
                .body_json
                .pointer("/usage/prompt_tokens")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            let ot = resp
                .body_json
                .pointer("/usage/completion_tokens")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            (t, it, ot)
        }
        AiProvider::Anthropic => {
            let t = resp
                .body_json
                .pointer("/content/0/text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let it = resp
                .body_json
                .pointer("/usage/input_tokens")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            let ot = resp
                .body_json
                .pointer("/usage/output_tokens")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            (t, it, ot)
        }
    };

    Ok(ProviderCompletion {
        text,
        input_tokens,
        output_tokens,
        model,
    })
}

pub fn provider_map_from_statuses(statuses: &[MaskedKeyStatus]) -> HashMap<String, MaskedKeyStatus> {
    statuses
        .iter()
        .map(|s| (s.provider.clone(), s.clone()))
        .collect()
}
