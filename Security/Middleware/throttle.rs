use daily_check_error::{AppError, AppResult, ErrorCode};
use std::time::{Duration, Instant};

/// Exponential unlock throttle backoff: 0s, 0s, 2s, 4s, 8s, 16s, 32s, 60s max.
pub struct UnlockThrottle {
    failed_attempts: u32,
    blocked_until: Option<Instant>,
}

impl Default for UnlockThrottle {
    fn default() -> Self {
        Self::new()
    }
}

impl UnlockThrottle {
    pub fn new() -> Self {
        Self {
            failed_attempts: 0,
            blocked_until: None,
        }
    }

    pub fn check(&self) -> AppResult<()> {
        if let Some(until) = self.blocked_until {
            let now = Instant::now();
            if now < until {
                let remaining = until.duration_since(now).as_secs().max(1);
                return Err(AppError::new(
                    ErrorCode::UnlockThrottled,
                    format!("Too many failed unlock attempts. Please wait {remaining} second(s)."),
                )
                .with_retry_after(remaining));
            }
        }
        Ok(())
    }

    pub fn record_failure(&mut self) -> u64 {
        self.failed_attempts = self.failed_attempts.saturating_add(1);
        let delay_secs = match self.failed_attempts {
            0..=2 => 0,
            3 => 2,
            4 => 4,
            5 => 8,
            6 => 16,
            7 => 32,
            _ => 60,
        };
        if delay_secs > 0 {
            self.blocked_until = Some(Instant::now() + Duration::from_secs(delay_secs));
        }
        delay_secs
    }

    pub fn record_success(&mut self) {
        self.failed_attempts = 0;
        self.blocked_until = None;
    }

    pub fn failed_attempts(&self) -> u32 {
        self.failed_attempts
    }
}
