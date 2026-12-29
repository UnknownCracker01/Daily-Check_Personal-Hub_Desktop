use daily_check_error::{map_ai_http_error, map_ai_network_error, AppError, AppResult, ErrorCode};
use daily_check_security::keyring::{mask_api_key, KeyringBackend, MaskedKeyStatus};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use url::Url;
use zeroize::Zeroizing;

pub const ALLOWED_AI_HOSTS: &[&str] = &[
    "generativelanguage.googleapis.com",
    "api.openai.com",
    "api.anthropic.com",
];

const EMBEDDED_AI_PROVIDERS_JSON: &str = include_str!("../../Settings/ai_providers.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderConfigEntry {
    pub display_name: String,
    #[serde(default)]
    pub endpoint_base: Option<String>,
    #[serde(default)]
    pub endpoint: Option<String>,
    #[serde(default)]
    pub anthropic_version: Option<String>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    pub default_model: String,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub input_cost_micro_usd_per_1m: i64,
    #[serde(default)]
    pub output_cost_micro_usd_per_1m: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiProviderCatalog {
    #[serde(default = "default_catalog_version")]
    pub version: u32,
    pub providers: BTreeMap<String, ProviderConfigEntry>,
}

fn default_catalog_version() -> u32 {
    1
}

impl AiProviderCatalog {
    /// Loads `Settings/ai_providers.json` from disk when present, falling back to the bundled offline copy.
    pub fn load(data_root: Option<&Path>) -> AppResult<Self> {
        let raw = if let Some(root) = data_root {
            let p = root.join("Settings").join("ai_providers.json");
            if p.exists() {
                fs::read_to_string(&p).map_err(|e| {
                    AppError::new(
                        ErrorCode::ValidationFailed,
                        "Could not read Settings/ai_providers.json.",
                    )
                    .with_internal(e.to_string())
                })?
            } else {
                EMBEDDED_AI_PROVIDERS_JSON.to_string()
            }
        } else {
            EMBEDDED_AI_PROVIDERS_JSON.to_string()
        };
        serde_json::from_str(&raw).map_err(|e| {
            AppError::new(
                ErrorCode::ValidationFailed,
                "Settings/ai_providers.json is invalid JSON or missing required provider fields.",
            )
            .with_internal(e.to_string())
        })
    }

    pub fn entry(&self, provider: AiProvider) -> Option<&ProviderConfigEntry> {
        self.providers.get(provider.as_str())
    }

    pub fn default_model(&self, provider: AiProvider) -> String {
        self.entry(provider)
            .map(|e| e.default_model.clone())
            .filter(|m| !m.trim().is_empty())
            .unwrap_or_else(|| provider.default_model().to_string())
    }

    pub fn endpoint_url_for(&self, provider: AiProvider, model: &str) -> AppResult<String> {
        let url = match provider {
            AiProvider::Gemini => {
                let base = self
                    .entry(provider)
                    .and_then(|e| e.endpoint_base.as_deref())
                    .unwrap_or("https://generativelanguage.googleapis.com/v1beta")
                    .trim_end_matches('/');
                let model_path = normalize_gemini_model_path(model);
                format!("{base}/{model_path}:generateContent")
            }
            AiProvider::Openai => self
                .entry(provider)
                .and_then(|e| e.endpoint.as_deref())
                .unwrap_or("https://api.openai.com/v1/chat/completions")
                .to_string(),
            AiProvider::Anthropic => self
                .entry(provider)
                .and_then(|e| e.endpoint.as_deref())
                .unwrap_or("https://api.anthropic.com/v1/messages")
                .to_string(),
        };
        validate_ai_endpoint_url(&url)?;
        Ok(url)
    }
}

/// Normalizes Gemini model IDs so both `"models/gemini-3.8-flash"` and `"gemini-3.8-flash"`
/// produce a single `"models/..."` URL segment without double-prefixing.
pub fn normalize_gemini_model_path(raw_model: &str) -> String {
    let trimmed = raw_model.trim().trim_start_matches('/');
    if trimmed.starts_with("models/") {
        trimmed.to_string()
    } else {
        format!("models/{trimmed}")
    }
}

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

    pub fn display_name(&self) -> &'static str {
        match self {
            AiProvider::Gemini => "Google Gemini",
            AiProvider::Openai => "OpenAI",
            AiProvider::Anthropic => "Anthropic",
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

    /// Reads the default model from the externalized `Settings/ai_providers.json` catalog.
    pub fn default_model(&self) -> &'static str {
        match self {
            AiProvider::Gemini => "models/gemini-3.8-flash",
            AiProvider::Openai => "gpt-4.1-mini",
            AiProvider::Anthropic => "claude-sonnet-4-6",
        }
    }

    pub fn settings_model_key(&self) -> &'static str {
        match self {
            AiProvider::Gemini => "ai_model_gemini",
            AiProvider::Openai => "ai_model_openai",
            AiProvider::Anthropic => "ai_model_anthropic",
        }
    }

    pub fn estimate_cost_micro_usd(&self, input_tokens: i64, output_tokens: i64) -> i64 {
        let (in_per_m, out_per_m) = AiProviderCatalog::load(None)
            .ok()
            .and_then(|cat| {
                cat.entry(*self)
                    .map(|e| (e.input_cost_micro_usd_per_1m, e.output_cost_micro_usd_per_1m))
            })
            .unwrap_or((100_000, 400_000));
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
        let provider_label = match url.host_str().unwrap_or_default() {
            "generativelanguage.googleapis.com" => "Google Gemini",
            "api.openai.com" => "OpenAI",
            "api.anthropic.com" => "Anthropic",
            _ => "AI Provider",
        };
        let mut builder = self.client.post(url).json(&req.body);
        for (k, v) in req.headers {
            builder = builder.header(k, v.as_str());
        }
        let resp = builder
            .send()
            .await
            .map_err(|e| map_ai_network_error(provider_label, e.is_timeout(), e.to_string()))?;
        let status = resp.status().as_u16();
        let bytes = resp.bytes().await.map_err(|e| {
            map_ai_network_error(provider_label, e.is_timeout(), e.to_string())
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
    pub last_headers: Arc<Mutex<Vec<(String, String)>>>,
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
        if let Ok(mut h) = self.last_headers.lock() {
            *h = req
                .headers
                .iter()
                .map(|(k, v)| (k.clone(), v.as_str().to_string()))
                .collect();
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
    call_provider_with_catalog(
        transport,
        keyring,
        workspace_id,
        provider,
        model_override,
        system_prompt,
        user_prompt,
        None,
    )
    .await
}

pub async fn call_provider_with_catalog<T: HttpTransport>(
    transport: &T,
    keyring: &dyn KeyringBackend,
    workspace_id: &str,
    provider: AiProvider,
    model_override: Option<&str>,
    system_prompt: &str,
    user_prompt: &str,
    data_root: Option<&Path>,
) -> AppResult<ProviderCompletion> {
    let catalog = AiProviderCatalog::load(data_root)?;
    let entry = catalog.entry(provider);
    let provider_label = entry
        .map(|e| e.display_name.as_str())
        .unwrap_or_else(|| provider.display_name());

    let account = provider.keyring_account_for_workspace(workspace_id);
    let api_key = keyring
        .get_secret(&account)?
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::AiKeyMissing,
                format!("No API key saved for {provider_label}."),
            )
        })?;
    let model = model_override
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(String::from)
        .unwrap_or_else(|| catalog.default_model(provider));
    let url = catalog.endpoint_url_for(provider, &model)?;

    let req = match provider {
        AiProvider::Gemini => ProviderHttpRequest {
            url,
            headers: vec![("x-goog-api-key".to_string(), api_key)],
            body: json!({
                "system_instruction": { "parts": [{ "text": system_prompt }] },
                "contents": [{ "role": "user", "parts": [{ "text": user_prompt }] }]
            }),
        },
        AiProvider::Openai => ProviderHttpRequest {
            url,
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
        AiProvider::Anthropic => {
            let anthropic_version = entry
                .and_then(|e| e.anthropic_version.as_deref())
                .unwrap_or("2023-06-01");
            let max_tokens = entry.and_then(|e| e.max_tokens).unwrap_or(2048);
            ProviderHttpRequest {
                url,
                headers: vec![
                    ("x-api-key".to_string(), api_key),
                    (
                        "anthropic-version".to_string(),
                        Zeroizing::new(anthropic_version.to_string()),
                    ),
                ],
                body: json!({
                    "model": model,
                    "max_tokens": max_tokens,
                    "system": system_prompt,
                    "messages": [{ "role": "user", "content": user_prompt }]
                }),
            }
        }
    };

    let resp = transport.post_json(req).await?;
    if resp.status < 200 || resp.status >= 300 {
        let raw_msg = resp
            .body_json
            .pointer("/error/message")
            .or_else(|| resp.body_json.pointer("/message"))
            .and_then(|v| v.as_str());
        return Err(map_ai_http_error(provider_label, &model, resp.status, raw_msg));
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
