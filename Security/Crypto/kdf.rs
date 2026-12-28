use argon2::{Algorithm, Argon2, Params, Version};
use daily_check_error::{AppError, AppResult, ErrorCode};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

pub const DEFAULT_ARGON2_MEMORY_KIB: u32 = 65_536; // 64 MiB
pub const DEFAULT_ARGON2_ITERATIONS: u32 = 3;
pub const DEFAULT_ARGON2_PARALLELISM: u32 = 1;
pub const KDF_KEY_LEN: usize = 32;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct KdfParams {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
}

impl KdfParams {
    pub fn production() -> Self {
        Self {
            memory_kib: DEFAULT_ARGON2_MEMORY_KIB,
            iterations: DEFAULT_ARGON2_ITERATIONS,
            parallelism: DEFAULT_ARGON2_PARALLELISM,
        }
    }

    /// Lightweight parameters solely for fast unit/integration tests.
    pub fn test_fast() -> Self {
        Self {
            memory_kib: 1024,
            iterations: 1,
            parallelism: 1,
        }
    }

    pub fn validate(&self) -> AppResult<()> {
        if self.memory_kib < 1024 || self.memory_kib > 1_048_576 {
            return Err(AppError::new(
                ErrorCode::EncryptionError,
                "KDF memory cost is outside safe bounds.",
            ));
        }
        if self.iterations < 1 || self.iterations > 16 {
            return Err(AppError::new(
                ErrorCode::EncryptionError,
                "KDF iteration count is outside safe bounds.",
            ));
        }
        if self.parallelism < 1 || self.parallelism > 16 {
            return Err(AppError::new(
                ErrorCode::EncryptionError,
                "KDF parallelism is outside safe bounds.",
            ));
        }
        Ok(())
    }
}

pub fn derive_key_argon2id(
    secret: &[u8],
    salt: &[u8],
    params: KdfParams,
) -> AppResult<Zeroizing<[u8; KDF_KEY_LEN]>> {
    params.validate()?;
    let a2_params = Params::new(
        params.memory_kib,
        params.iterations,
        params.parallelism,
        Some(KDF_KEY_LEN),
    )
    .map_err(|e| {
        AppError::new(ErrorCode::EncryptionError, "Failed to configure Argon2id.")
            .with_internal(e.to_string())
    })?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, a2_params);
    let mut derived = Zeroizing::new([0u8; KDF_KEY_LEN]);
    argon2
        .hash_password_into(secret, salt, derived.as_mut())
        .map_err(|e| {
            AppError::new(ErrorCode::EncryptionError, "Key derivation failed.")
                .with_internal(e.to_string())
        })?;
    Ok(derived)
}
