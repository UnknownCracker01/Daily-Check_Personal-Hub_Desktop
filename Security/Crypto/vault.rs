use crate::crypto::kdf::{derive_key_argon2id, KdfParams};
use crate::crypto::recovery_key::{generate_recovery_key, verify_and_decode_recovery_key};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use daily_check_error::{AppError, AppResult, ErrorCode};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

pub const MIN_PASSPHRASE_CHARS: usize = 12;

#[derive(Zeroize, ZeroizeOnDrop)]
pub struct MasterKey(pub [u8; 32]);

impl MasterKey {
    pub fn generate() -> Self {
        let mut bytes = [0u8; 32];
        OsRng.fill_bytes(&mut bytes);
        Self(bytes)
    }

    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }

    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }

    pub fn to_sqlcipher_hex_key(&self) -> Zeroizing<String> {
        Zeroizing::new(hex::encode(self.0))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WrappedKeySlot {
    pub salt_b64: String,
    pub nonce_b64: String,
    pub ciphertext_b64: String,
    pub kdf_params: KdfParams,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultHeader {
    pub format_version: u32,
    pub workspace_id: String,
    pub workspace_name: String,
    pub owner_name: String,
    pub key_epoch: u64,
    pub passphrase_slot: WrappedKeySlot,
    pub recovery_slot: WrappedKeySlot,
}

pub fn validate_passphrase_strength(passphrase: &str) -> AppResult<()> {
    if passphrase.chars().count() < MIN_PASSPHRASE_CHARS {
        return Err(AppError::new(
            ErrorCode::WeakPassphrase,
            format!("Passphrase must be at least {MIN_PASSPHRASE_CHARS} characters long."),
        )
        .with_field_hint("passphrase", "Use a memorable passphrase of 12 or more characters."));
    }
    Ok(())
}

fn slot_aad(workspace_id: &str, key_epoch: u64, purpose: &str) -> Vec<u8> {
    format!("daily-check-vault-v1|{workspace_id}|epoch={key_epoch}|slot={purpose}").into_bytes()
}

fn wrap_master_key(
    master_key: &MasterKey,
    secret: &[u8],
    kdf_params: KdfParams,
    aad: &[u8],
) -> AppResult<WrappedKeySlot> {
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 24];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce_bytes);

    let kek = derive_key_argon2id(secret, &salt, kdf_params)?;
    let cipher = XChaCha20Poly1305::new(kek.as_ref().into());
    let nonce = XNonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: master_key.as_bytes(),
                aad,
            },
        )
        .map_err(|e| {
            AppError::new(ErrorCode::EncryptionError, "Failed to wrap master key.")
                .with_internal(e.to_string())
        })?;

    Ok(WrappedKeySlot {
        salt_b64: B64.encode(salt),
        nonce_b64: B64.encode(nonce_bytes),
        ciphertext_b64: B64.encode(ciphertext),
        kdf_params,
    })
}

fn unwrap_master_key(
    slot: &WrappedKeySlot,
    secret: &[u8],
    aad: &[u8],
    err_code: ErrorCode,
    err_msg: &str,
) -> AppResult<MasterKey> {
    let salt = B64
        .decode(&slot.salt_b64)
        .map_err(|_| AppError::new(ErrorCode::EncryptionError, "Corrupted vault salt."))?;
    let nonce_bytes = B64
        .decode(&slot.nonce_b64)
        .map_err(|_| AppError::new(ErrorCode::EncryptionError, "Corrupted vault nonce."))?;
    let ciphertext = B64
        .decode(&slot.ciphertext_b64)
        .map_err(|_| AppError::new(ErrorCode::EncryptionError, "Corrupted vault ciphertext."))?;

    if nonce_bytes.len() != 24 || salt.len() < 8 {
        return Err(AppError::new(
            ErrorCode::EncryptionError,
            "Vault header metadata is invalid.",
        ));
    }

    let kek = derive_key_argon2id(secret, &salt, slot.kdf_params)?;
    let cipher = XChaCha20Poly1305::new(kek.as_ref().into());
    let nonce = XNonce::from_slice(&nonce_bytes);
    let plaintext = Zeroizing::new(
        cipher
            .decrypt(
                nonce,
                Payload {
                    msg: &ciphertext,
                    aad,
                },
            )
            .map_err(|_| AppError::new(err_code, err_msg))?,
    );

    if plaintext.len() != 32 {
        return Err(AppError::new(
            ErrorCode::EncryptionError,
            "Unwrapped master key length is invalid.",
        ));
    }
    let mut mk = [0u8; 32];
    mk.copy_from_slice(&plaintext);
    Ok(MasterKey::from_bytes(mk))
}

impl VaultHeader {
    /// Creates a brand new vault header, returning (header, master_key, one_time_recovery_key).
    pub fn create_new(
        workspace_name: String,
        owner_name: String,
        passphrase: &str,
        kdf_params: KdfParams,
    ) -> AppResult<(Self, MasterKey, Zeroizing<String>)> {
        validate_passphrase_strength(passphrase)?;
        let workspace_id = Uuid::now_v7().to_string();
        let key_epoch = 1u64;
        let master_key = MasterKey::generate();
        let recovery_key = generate_recovery_key();
        let recovery_raw = verify_and_decode_recovery_key(&recovery_key)?;

        let passphrase_slot = wrap_master_key(
            &master_key,
            passphrase.as_bytes(),
            kdf_params,
            &slot_aad(&workspace_id, key_epoch, "passphrase"),
        )?;
        let recovery_slot = wrap_master_key(
            &master_key,
            recovery_raw.as_ref(),
            kdf_params,
            &slot_aad(&workspace_id, key_epoch, "recovery"),
        )?;

        Ok((
            Self {
                format_version: 1,
                workspace_id,
                workspace_name,
                owner_name,
                key_epoch,
                passphrase_slot,
                recovery_slot,
            },
            master_key,
            recovery_key,
        ))
    }

    pub fn unlock_with_passphrase(&self, passphrase: &str) -> AppResult<MasterKey> {
        unwrap_master_key(
            &self.passphrase_slot,
            passphrase.as_bytes(),
            &slot_aad(&self.workspace_id, self.key_epoch, "passphrase"),
            ErrorCode::InvalidPassphrase,
            "The passphrase did not unlock this workspace.",
        )
    }

    pub fn unlock_with_recovery_key(&self, recovery_key: &str) -> AppResult<MasterKey> {
        let raw = verify_and_decode_recovery_key(recovery_key)?;
        unwrap_master_key(
            &self.recovery_slot,
            raw.as_ref(),
            &slot_aad(&self.workspace_id, self.key_epoch, "recovery"),
            ErrorCode::InvalidRecoveryKey,
            "The Recovery Key did not unlock this workspace.",
        )
    }

    /// Re-wraps the existing master key under a new passphrase & fresh Recovery Key, incrementing key_epoch.
    pub fn rotate_keys(
        &mut self,
        master_key: &MasterKey,
        new_passphrase: &str,
        kdf_params: KdfParams,
    ) -> AppResult<Zeroizing<String>> {
        validate_passphrase_strength(new_passphrase)?;
        let next_epoch = self.key_epoch.saturating_add(1);
        let new_recovery = generate_recovery_key();
        let recovery_raw = verify_and_decode_recovery_key(&new_recovery)?;

        let passphrase_slot = wrap_master_key(
            master_key,
            new_passphrase.as_bytes(),
            kdf_params,
            &slot_aad(&self.workspace_id, next_epoch, "passphrase"),
        )?;
        let recovery_slot = wrap_master_key(
            master_key,
            recovery_raw.as_ref(),
            kdf_params,
            &slot_aad(&self.workspace_id, next_epoch, "recovery"),
        )?;

        self.key_epoch = next_epoch;
        self.passphrase_slot = passphrase_slot;
        self.recovery_slot = recovery_slot;
        Ok(new_recovery)
    }

    /// Changes only the passphrase slot, keeping the recovery key intact at a new key epoch?
    /// To preserve AAD epoch integrity, rotates both slots only via rotate_keys or re-wraps passphrase slot with same epoch.
    pub fn change_passphrase(
        &mut self,
        master_key: &MasterKey,
        new_passphrase: &str,
        kdf_params: KdfParams,
    ) -> AppResult<()> {
        validate_passphrase_strength(new_passphrase)?;
        let passphrase_slot = wrap_master_key(
            master_key,
            new_passphrase.as_bytes(),
            kdf_params,
            &slot_aad(&self.workspace_id, self.key_epoch, "passphrase"),
        )?;
        self.passphrase_slot = passphrase_slot;
        Ok(())
    }
}
