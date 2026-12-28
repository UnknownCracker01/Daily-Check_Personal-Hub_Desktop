use daily_check_error::{AppError, AppResult, ErrorCode};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use zeroize::Zeroizing;

pub const KEYRING_SERVICE_NAME: &str = "com.dailycheck.personalhub.desktop";
pub const KEYRING_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MaskedKeyStatus {
    pub provider: String,
    pub configured: bool,
    pub masked_id: Option<String>,
}

pub fn mask_api_key(raw: &str) -> String {
    let trimmed = raw.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 4 {
        "••••".to_string()
    } else {
        let tail: String = chars[chars.len() - 4..].iter().collect();
        format!("••••{tail}")
    }
}

pub trait KeyringBackend: Send + Sync {
    fn set_secret(&self, account: &str, secret: &str) -> AppResult<()>;
    fn get_secret(&self, account: &str) -> AppResult<Option<Zeroizing<String>>>;
    fn delete_secret(&self, account: &str) -> AppResult<()>;
}

/// Real OS Keychain backend isolated on a dedicated OS thread with a strict timeout.
#[derive(Default)]
pub struct OsKeyringBackend;

impl OsKeyringBackend {
    pub fn new() -> Self {
        Self
    }

    fn run_isolated<T, F>(&self, op: F) -> AppResult<T>
    where
        T: Send + 'static,
        F: FnOnce() -> AppResult<T> + Send + 'static,
    {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::Builder::new()
            .name("dc-keyring-worker".to_string())
            .spawn(move || {
                let _ = tx.send(op());
            })
            .map_err(|e| {
                AppError::new(
                    ErrorCode::KeyringUnavailable,
                    "Could not start OS keychain worker thread.",
                )
                .with_internal(e.to_string())
            })?;

        match rx.recv_timeout(KEYRING_TIMEOUT) {
            Ok(result) => result,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => Err(AppError::new(
                ErrorCode::KeyringTimeout,
                "The OS keychain timed out while processing the credential request.",
            )),
            Err(_) => Err(AppError::new(
                ErrorCode::KeyringUnavailable,
                "The OS keychain worker terminated unexpectedly.",
            )),
        }
    }
}

impl KeyringBackend for OsKeyringBackend {
    fn set_secret(&self, account: &str, secret: &str) -> AppResult<()> {
        let account = account.to_string();
        let secret = Zeroizing::new(secret.to_string());
        self.run_isolated(move || {
            let entry = keyring::Entry::new(KEYRING_SERVICE_NAME, &account).map_err(|e| {
                AppError::new(ErrorCode::KeyringUnavailable, "OS keychain is unavailable.")
                    .with_internal(e.to_string())
            })?;
            entry.set_password(&secret).map_err(|e| {
                AppError::new(
                    ErrorCode::KeyringUnavailable,
                    "Failed to store API key inside OS keychain.",
                )
                .with_internal(e.to_string())
            })
        })
    }

    fn get_secret(&self, account: &str) -> AppResult<Option<Zeroizing<String>>> {
        let account = account.to_string();
        self.run_isolated(move || {
            let entry = keyring::Entry::new(KEYRING_SERVICE_NAME, &account).map_err(|e| {
                AppError::new(ErrorCode::KeyringUnavailable, "OS keychain is unavailable.")
                    .with_internal(e.to_string())
            })?;
            match entry.get_password() {
                Ok(val) => Ok(Some(Zeroizing::new(val))),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(e) => Err(AppError::new(
                    ErrorCode::KeyringUnavailable,
                    "Failed to read API key from OS keychain.",
                )
                .with_internal(e.to_string())),
            }
        })
    }

    fn delete_secret(&self, account: &str) -> AppResult<()> {
        let account = account.to_string();
        self.run_isolated(move || {
            let entry = keyring::Entry::new(KEYRING_SERVICE_NAME, &account).map_err(|e| {
                AppError::new(ErrorCode::KeyringUnavailable, "OS keychain is unavailable.")
                    .with_internal(e.to_string())
            })?;
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(AppError::new(
                    ErrorCode::KeyringUnavailable,
                    "Failed to remove API key from OS keychain.",
                )
                .with_internal(e.to_string())),
            }
        })
    }
}

/// Deterministic in-memory KeyringBackend for tests, supporting simulated failures.
#[derive(Clone, Default)]
pub struct MockKeyringBackend {
    store: Arc<Mutex<HashMap<String, Zeroizing<String>>>>,
    fail_mode: Arc<Mutex<Option<ErrorCode>>>,
}

impl MockKeyringBackend {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_failure_mode(&self, code: Option<ErrorCode>) {
        if let Ok(mut guard) = self.fail_mode.lock() {
            *guard = code;
        }
    }

    fn check_failure(&self) -> AppResult<()> {
        if let Ok(guard) = self.fail_mode.lock() {
            if let Some(code) = *guard {
                return Err(AppError::new(code, "Simulated OS keychain failure."));
            }
        }
        Ok(())
    }
}

impl KeyringBackend for MockKeyringBackend {
    fn set_secret(&self, account: &str, secret: &str) -> AppResult<()> {
        self.check_failure()?;
        let mut guard = self.store.lock().map_err(|_| {
            AppError::new(ErrorCode::InternalError, "Mock keyring lock poisoned.")
        })?;
        guard.insert(account.to_string(), Zeroizing::new(secret.to_string()));
        Ok(())
    }

    fn get_secret(&self, account: &str) -> AppResult<Option<Zeroizing<String>>> {
        self.check_failure()?;
        let guard = self.store.lock().map_err(|_| {
            AppError::new(ErrorCode::InternalError, "Mock keyring lock poisoned.")
        })?;
        Ok(guard.get(account).cloned())
    }

    fn delete_secret(&self, account: &str) -> AppResult<()> {
        self.check_failure()?;
        let mut guard = self.store.lock().map_err(|_| {
            AppError::new(ErrorCode::InternalError, "Mock keyring lock poisoned.")
        })?;
        guard.remove(account);
        Ok(())
    }
}
