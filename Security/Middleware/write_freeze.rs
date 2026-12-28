use daily_check_error::{AppError, AppResult, ErrorCode};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, RwLock};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WriteFreezeStatus {
    pub active: bool,
    pub reason: Option<String>,
    pub started_at: Option<String>,
}

impl Default for WriteFreezeStatus {
    fn default() -> Self {
        Self {
            active: false,
            reason: None,
            started_at: None,
        }
    }
}

#[derive(Clone, Default)]
pub struct WriteFreezeCoordinator {
    state: Arc<RwLock<WriteFreezeStatus>>,
}

impl WriteFreezeCoordinator {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn status(&self) -> WriteFreezeStatus {
        self.state.read().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn assert_writable(&self) -> AppResult<()> {
        let status = self.status();
        if status.active {
            let reason = status
                .reason
                .unwrap_or_else(|| "Backup or restore in progress".to_string());
            return Err(AppError::new(
                ErrorCode::WriteFreezeActive,
                format!("Workspace writes are temporarily frozen: {reason}."),
            ));
        }
        Ok(())
    }

    /// Acquires an exclusive RAII write-freeze lease that automatically lifts on drop.
    pub fn acquire_lease(&self, reason: impl Into<String>, started_at: impl Into<String>) -> AppResult<WriteFreezeLease> {
        let mut guard = self.state.write().map_err(|_| {
            AppError::new(ErrorCode::InternalError, "Write-freeze coordinator lock poisoned.")
        })?;
        if guard.active {
            return Err(AppError::new(
                ErrorCode::WriteFreezeActive,
                "Another backup or restore operation already holds the Write-Freeze lock.",
            ));
        }
        guard.active = true;
        guard.reason = Some(reason.into());
        guard.started_at = Some(started_at.into());
        Ok(WriteFreezeLease {
            coordinator: self.clone(),
        })
    }
}

pub struct WriteFreezeLease {
    coordinator: WriteFreezeCoordinator,
}

impl Drop for WriteFreezeLease {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.coordinator.state.write() {
            guard.active = false;
            guard.reason = None;
            guard.started_at = None;
        }
    }
}
