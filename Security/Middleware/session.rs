use daily_check_error::{AppError, AppResult, ErrorCode};
use rand::rngs::OsRng;
use rand::RngCore;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

pub const SESSION_TOKEN_BYTES: usize = 32;

/// RAM-only 256-bit session token verified in constant time.
pub struct SessionManager {
    active_token_hex: Option<Zeroizing<String>>,
}

impl Default for SessionManager {
    fn default() -> Self {
        Self::new()
    }
}

impl SessionManager {
    pub fn new() -> Self {
        Self {
            active_token_hex: None,
        }
    }

    pub fn issue(&mut self) -> Zeroizing<String> {
        let mut bytes = Zeroizing::new([0u8; SESSION_TOKEN_BYTES]);
        OsRng.fill_bytes(bytes.as_mut());
        let hex_tok = Zeroizing::new(hex::encode(bytes.as_ref()));
        self.active_token_hex = Some(hex_tok.clone());
        hex_tok
    }

    pub fn is_active(&self) -> bool {
        self.active_token_hex.is_some()
    }

    pub fn clear(&mut self) {
        self.active_token_hex = None;
    }

    pub fn verify(&self, candidate: Option<&str>) -> AppResult<()> {
        let active = self.active_token_hex.as_ref().ok_or_else(|| {
            AppError::new(
                ErrorCode::VaultLocked,
                "The workspace is currently locked.",
            )
        })?;
        let provided = candidate.ok_or_else(|| {
            AppError::new(
                ErrorCode::UnauthorizedSession,
                "Missing session token for protected operation.",
            )
        })?;
        let eq: bool = active.as_bytes().ct_eq(provided.as_bytes()).into();
        if !eq {
            return Err(AppError::new(
                ErrorCode::UnauthorizedSession,
                "Invalid or expired session token.",
            ));
        }
        Ok(())
    }
}
