use daily_check_error::{AppError, AppResult, ErrorCode};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::time::timeout;

pub const MAX_PLUGIN_MEMORY_BYTES: usize = 32 * 1024 * 1024; // 32 MiB
pub const MAX_PLUGIN_FUEL: u64 = 5_000_000;
pub const MAX_PLUGIN_IO_BYTES: usize = 256 * 1024; // 256 KiB
pub const PLUGIN_WALL_CLOCK_TIMEOUT: Duration = Duration::from_secs(2);

pub const ALLOWED_PLUGIN_PERMISSIONS: &[&str] = &[
    "compute:transform",
    "summary:format",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher_pubkey_hex: String,
    pub wasm_sha256_hex: String,
    pub requested_permissions: Vec<String>,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginRunRequest {
    pub wasm_bytes: Vec<u8>,
    pub input_value: i64,
    pub max_memory_bytes: usize,
    pub max_fuel: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginRunResponse {
    pub ok: bool,
    pub result_value: Option<i64>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

/// Layer 1 & 2: Verifies Ed25519 signature over RAW manifest bytes **BEFORE** parsing JSON,
/// checks publisher revocation list, verifies closed permission allowlist, and checks WASM SHA-256.
pub fn verify_plugin_bundle(
    manifest_raw_bytes: &[u8],
    signature_hex: &str,
    publisher_pubkey_hex: &str,
    wasm_bytes: &[u8],
    revoked_pubkeys: &BTreeSet<String>,
) -> AppResult<PluginManifest> {
    let pub_norm = publisher_pubkey_hex.trim().to_ascii_lowercase();
    if revoked_pubkeys.contains(&pub_norm) {
        return Err(AppError::new(
            ErrorCode::PluginPublisherRevoked,
            "This plugin publisher key has been revoked.",
        ));
    }

    let pub_bytes = hex::decode(&pub_norm).map_err(|_| {
        AppError::new(
            ErrorCode::PluginSignatureInvalid,
            "Publisher public key hex is invalid.",
        )
    })?;
    let pub_arr: [u8; 32] = pub_bytes.try_into().map_err(|_| {
        AppError::new(
            ErrorCode::PluginSignatureInvalid,
            "Publisher Ed25519 public key must be 32 bytes.",
        )
    })?;
    let verifying_key = VerifyingKey::from_bytes(&pub_arr).map_err(|_| {
        AppError::new(
            ErrorCode::PluginSignatureInvalid,
            "Invalid Ed25519 public key curve point.",
        )
    })?;

    let sig_bytes = hex::decode(signature_hex.trim()).map_err(|_| {
        AppError::new(
            ErrorCode::PluginSignatureInvalid,
            "Plugin signature hex is invalid.",
        )
    })?;
    let sig_arr: [u8; 64] = sig_bytes.try_into().map_err(|_| {
        AppError::new(
            ErrorCode::PluginSignatureInvalid,
            "Plugin Ed25519 signature must be 64 bytes.",
        )
    })?;
    let signature = Signature::from_bytes(&sig_arr);

    // CRITICAL: Verify signature over RAW bytes before JSON parsing!
    verifying_key
        .verify(manifest_raw_bytes, &signature)
        .map_err(|_| {
            AppError::new(
                ErrorCode::PluginSignatureInvalid,
                "Plugin manifest Ed25519 signature verification failed.",
            )
        })?;

    // Now safe to parse strictly
    let val = daily_check_security::validators::json_guard::parse_strict_json(
        manifest_raw_bytes,
        64 * 1024,
    )?;
    let manifest: PluginManifest = serde_json::from_value(val).map_err(|e| {
        AppError::new(ErrorCode::ValidationFailed, "Plugin manifest schema is invalid.")
            .with_internal(e.to_string())
    })?;

    if manifest.publisher_pubkey_hex.to_ascii_lowercase() != pub_norm {
        return Err(AppError::new(
            ErrorCode::PluginSignatureInvalid,
            "Manifest publisher key does not match the signing key.",
        ));
    }

    // Closed permission allowlist check
    for perm in &manifest.requested_permissions {
        if !ALLOWED_PLUGIN_PERMISSIONS.contains(&perm.as_str()) {
            return Err(AppError::new(
                ErrorCode::PluginPermissionDenied,
                format!("Plugin requests disallowed permission '{perm}'."),
            ));
        }
    }

    // WASM SHA-256 integrity pin
    if wasm_bytes.len() > 8 * 1024 * 1024 {
        return Err(AppError::new(
            ErrorCode::PluginMemoryExceeded,
            "Plugin WASM binary exceeds 8 MiB limit.",
        ));
    }
    let wasm_digest = hex::encode(Sha256::digest(wasm_bytes));
    if wasm_digest != manifest.wasm_sha256_hex.to_ascii_lowercase() {
        return Err(AppError::new(
            ErrorCode::PluginSignatureInvalid,
            "Plugin WASM binary SHA-256 hash does not match signed manifest.",
        ));
    }

    Ok(manifest)
}

pub fn check_plugin_grants(requested: &[String], granted: &[String]) -> AppResult<()> {
    for perm in requested {
        if !granted.contains(perm) {
            return Err(AppError::new(
                ErrorCode::PluginPermissionDenied,
                format!("Permission '{perm}' has not been granted to this plugin."),
            ));
        }
    }
    Ok(())
}

/// Runs a WASM module inside an isolated child process (`env_clear()`, zero WASI, zero host imports,
/// 32 MiB memory cap, fuel cap, I/O cap, and 2-second wall-clock kill timer).
pub async fn run_plugin_out_of_process(
    worker_bin: &std::path::Path,
    wasm_bytes: &[u8],
    input_value: i64,
    wall_timeout: Duration,
) -> AppResult<i64> {
    let req = PluginRunRequest {
        wasm_bytes: wasm_bytes.to_vec(),
        input_value,
        max_memory_bytes: MAX_PLUGIN_MEMORY_BYTES,
        max_fuel: MAX_PLUGIN_FUEL,
    };
    let payload = serde_json::to_vec(&req).map_err(|e| {
        AppError::new(ErrorCode::PluginExecutionError, "Failed to encode plugin request.")
            .with_internal(e.to_string())
    })?;

    let mut child = Command::new(worker_bin)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| {
            AppError::new(
                ErrorCode::PluginExecutionError,
                "Could not launch isolated plugin worker process.",
            )
            .with_internal(e.to_string())
        })?;

    if let Some(mut stdin) = child.stdin.take() {
        let len_prefix = (payload.len() as u32).to_be_bytes();
        let _ = stdin.write_all(&len_prefix).await;
        let _ = stdin.write_all(&payload).await;
        let _ = stdin.shutdown().await;
    }

    let mut stdout = child.stdout.take().ok_or_else(|| {
        AppError::new(ErrorCode::PluginExecutionError, "Plugin worker stdout missing.")
    })?;

    let read_fut = async move {
        let mut len_buf = [0u8; 4];
        let first = stdout.read_exact(&mut len_buf).await;
        if let Err(e) = first {
            // Worker died before replying (e.g. hard resource-limit abort). The OS reports this
            // differently on each platform (signal on Unix, NTSTATUS 0xC... on Windows).
            let status = child.wait().await.ok();
            return Ok::<_, std::io::Error>(Err((e, status)));
        }
        let resp_len = u32::from_be_bytes(len_buf) as usize;
        if resp_len > MAX_PLUGIN_IO_BYTES {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "plugin output exceeded cap",
            ));
        }
        let mut body = vec![0u8; resp_len];
        stdout.read_exact(&mut body).await?;
        let _ = child.wait().await?;
        Ok(Ok(body))
    };

    let body = match timeout(wall_timeout, read_fut)
        .await
        .map_err(|_| {
            AppError::new(
                ErrorCode::PluginTimeout,
                "Plugin exceeded its 2-second wall-clock limit and was killed.",
            )
        })?
        .map_err(|e| {
            AppError::new(
                ErrorCode::PluginExecutionError,
                "Plugin worker terminated without a valid response.",
            )
            .with_internal(e.to_string())
        })? {
        Ok(body) => body,
        Err((e, status)) => {
            let code = if status.map(worker_killed_by_resource_fault).unwrap_or(false) {
                ErrorCode::PluginMemoryExceeded
            } else {
                ErrorCode::PluginExecutionError
            };
            return Err(AppError::new(
                code,
                "Plugin worker terminated without a valid response.",
            )
            .with_internal(e.to_string()));
        }
    };

    let resp: PluginRunResponse = serde_json::from_slice(&body).map_err(|e| {
        AppError::new(
            ErrorCode::PluginExecutionError,
            "Plugin worker returned malformed output.",
        )
        .with_internal(e.to_string())
    })?;

    if resp.ok {
        Ok(resp.result_value.unwrap_or(0))
    } else {
        let code = match resp.error_code.as_deref() {
            Some("MEMORY_OR_FUEL") => ErrorCode::PluginMemoryExceeded,
            _ => ErrorCode::PluginExecutionError,
        };
        Err(AppError::new(
            code,
            resp.error_message
                .unwrap_or_else(|| "Plugin execution failed inside sandbox.".to_string()),
        ))
    }
}

/// True when the worker was aborted by the OS for a memory/stack fault: killed by a signal on Unix,
/// or an NTSTATUS error code (0xC0000000..) such as access violation / stack overflow on Windows.
fn worker_killed_by_resource_fault(status: std::process::ExitStatus) -> bool {
    match status.code() {
        None => true,
        Some(c) => (c as u32) >= 0xC000_0000,
    }
}

/// Maps a Wasmtime execution error to a platform-independent code: fuel exhaustion and linear
/// memory/table growth traps become `MEMORY_OR_FUEL`; everything else stays a plain trap.
fn classify_wasmtime_error(e: &wasmtime::Error) -> &'static str {
    if let Some(t) = e.downcast_ref::<wasmtime::Trap>() {
        if matches!(t, wasmtime::Trap::OutOfFuel) {
            return "MEMORY_OR_FUEL";
        }
    }
    let msg = format!("{e:?}").to_ascii_lowercase();
    if msg.contains("fuel") || msg.contains("memory") || msg.contains("resource limit") {
        "MEMORY_OR_FUEL"
    } else {
        "TRAP"
    }
}

/// Core zero-WASI Wasmtime sandbox executor (invoked inside `daily-check-plugin-worker`).
pub fn execute_wasm_sandboxed(req: &PluginRunRequest) -> PluginRunResponse {
    use wasmtime::{Config, Engine, Linker, Module, Store, StoreLimitsBuilder};

    let mut config = Config::new();
    config.consume_fuel(true);
    config.wasm_simd(false);
    config.wasm_relaxed_simd(false);

    let engine = match Engine::new(&config) {
        Ok(e) => e,
        Err(e) => {
            return PluginRunResponse {
                ok: false,
                result_value: None,
                error_code: Some("ENGINE".into()),
                error_message: Some(e.to_string()),
            }
        }
    };

    let module = match Module::new(&engine, &req.wasm_bytes) {
        Ok(m) => m,
        Err(e) => {
            return PluginRunResponse {
                ok: false,
                result_value: None,
                error_code: Some("MODULE".into()),
                error_message: Some(format!("Invalid WASM module: {e}")),
            }
        }
    };

    // Refuse ANY imports — zero WASI, zero host imports
    if module.imports().next().is_some() {
        return PluginRunResponse {
            ok: false,
            result_value: None,
            error_code: Some("FORBIDDEN_IMPORT".into()),
            error_message: Some("Plugin refused: host/WASI imports are strictly forbidden.".into()),
        };
    }

    let limits = StoreLimitsBuilder::new()
        .memory_size(req.max_memory_bytes)
        .instances(1)
        .tables(1)
        .build();
    let mut store = Store::new(&engine, limits);
    store.limiter(|lim| lim);
    if let Err(e) = store.set_fuel(req.max_fuel) {
        return PluginRunResponse {
            ok: false,
            result_value: None,
            error_code: Some("FUEL".into()),
            error_message: Some(e.to_string()),
        };
    }

    // Empty linker: zero host functions
    let linker: Linker<wasmtime::StoreLimits> = Linker::new(&engine);
    let instance = match linker.instantiate(&mut store, &module) {
        Ok(i) => i,
        Err(e) => {
            return PluginRunResponse {
                ok: false,
                result_value: None,
                error_code: Some("MEMORY_OR_FUEL".into()),
                error_message: Some(format!("Sandbox instantiation blocked: {e}")),
            }
        }
    };

    let func = match instance.get_typed_func::<i64, i64>(&mut store, "run") {
        Ok(f) => f,
        Err(_) => {
            return PluginRunResponse {
                ok: false,
                result_value: None,
                error_code: Some("MISSING_EXPORT".into()),
                error_message: Some("Plugin must export function 'run(i64) -> i64'.".into()),
            }
        }
    };

    match func.call(&mut store, req.input_value) {
        Ok(val) => PluginRunResponse {
            ok: true,
            result_value: Some(val),
            error_code: None,
            error_message: None,
        },
        Err(e) => PluginRunResponse {
            ok: false,
            result_value: None,
            error_code: Some(classify_wasmtime_error(&e).into()),
            error_message: Some(format!("Plugin halted by sandbox limit: {e}")),
        },
    }
}
