use crate::crypto::kdf::{derive_key_argon2id, KdfParams};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use daily_check_error::{AppError, AppResult, ErrorCode};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use uuid::Uuid;
use zeroize::Zeroizing;

pub const ENVELOPE_MAGIC: &str = "DAILY_CHECK_ENCRYPTED_BACKUP_V1";
pub const CHUNK_SIZE_BYTES: usize = 64 * 1024;
pub const MAX_BACKUP_CHUNKS: usize = 4096; // 256 MiB max

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptedChunk {
    pub index: u32,
    pub is_final: bool,
    pub nonce_b64: String,
    pub ciphertext_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptedBackupEnvelope {
    pub magic: String,
    pub backup_id: String,
    pub schema_version: u32,
    pub created_at: String,
    pub kdf_params: KdfParams,
    pub salt_b64: String,
    pub chunk_count: u32,
    pub manifest_sha256_hex: String,
    pub chunks: Vec<EncryptedChunk>,
}

fn chunk_aad(backup_id: &str, schema_version: u32, index: u32, is_final: bool) -> Vec<u8> {
    format!("dc-backup-v1|{backup_id}|schema={schema_version}|idx={index}|final={is_final}")
        .into_bytes()
}

fn compute_manifest_hash(
    backup_id: &str,
    schema_version: u32,
    salt_b64: &str,
    chunks: &[EncryptedChunk],
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(ENVELOPE_MAGIC.as_bytes());
    hasher.update(backup_id.as_bytes());
    hasher.update(schema_version.to_le_bytes());
    hasher.update(salt_b64.as_bytes());
    hasher.update((chunks.len() as u32).to_le_bytes());
    for chunk in chunks {
        hasher.update(chunk.index.to_le_bytes());
        hasher.update([chunk.is_final as u8]);
        hasher.update(chunk.nonce_b64.as_bytes());
        hasher.update(chunk.ciphertext_b64.as_bytes());
    }
    hex::encode(hasher.finalize())
}

pub fn encrypt_backup_bytes(
    plaintext: &[u8],
    passphrase: &str,
    schema_version: u32,
    created_at: String,
    kdf_params: KdfParams,
) -> AppResult<EncryptedBackupEnvelope> {
    if passphrase.is_empty() {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "Backup encryption passphrase cannot be empty.",
        ));
    }
    kdf_params.validate()?;

    let backup_id = Uuid::now_v7().to_string();
    let mut salt = [0u8; 16];
    OsRng.fill_bytes(&mut salt);
    let salt_b64 = B64.encode(salt);
    let key = derive_key_argon2id(passphrase.as_bytes(), &salt, kdf_params)?;
    let cipher = XChaCha20Poly1305::new(key.as_ref().into());

    let raw_chunks: Vec<&[u8]> = if plaintext.is_empty() {
        vec![&[]]
    } else {
        plaintext.chunks(CHUNK_SIZE_BYTES).collect()
    };

    if raw_chunks.len() > MAX_BACKUP_CHUNKS {
        return Err(AppError::new(
            ErrorCode::JsonSizeExceeded,
            "Backup data exceeds the maximum supported chunk count.",
        ));
    }

    let mut chunks = Vec::with_capacity(raw_chunks.len());
    for (idx, data) in raw_chunks.iter().enumerate() {
        let is_final = idx + 1 == raw_chunks.len();
        let mut nonce_bytes = [0u8; 24];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = XNonce::from_slice(&nonce_bytes);
        let aad = chunk_aad(&backup_id, schema_version, idx as u32, is_final);
        let ct = cipher
            .encrypt(nonce, Payload { msg: data, aad: &aad })
            .map_err(|e| {
                AppError::new(ErrorCode::EncryptionError, "Failed to encrypt backup chunk.")
                    .with_internal(e.to_string())
            })?;
        chunks.push(EncryptedChunk {
            index: idx as u32,
            is_final,
            nonce_b64: B64.encode(nonce_bytes),
            ciphertext_b64: B64.encode(ct),
        });
    }

    let manifest_sha256_hex =
        compute_manifest_hash(&backup_id, schema_version, &salt_b64, &chunks);

    Ok(EncryptedBackupEnvelope {
        magic: ENVELOPE_MAGIC.to_string(),
        backup_id,
        schema_version,
        created_at,
        kdf_params,
        salt_b64,
        chunk_count: chunks.len() as u32,
        manifest_sha256_hex,
        chunks,
    })
}

/// Validates envelope structure and manifest SHA-256 BEFORE invoking expensive Argon2id KDF,
/// then authenticates every chunk before returning plaintext.
pub fn decrypt_backup_envelope(
    envelope: &EncryptedBackupEnvelope,
    passphrase: &str,
) -> AppResult<Zeroizing<Vec<u8>>> {
    if envelope.magic != ENVELOPE_MAGIC {
        return Err(AppError::new(
            ErrorCode::BackupTampered,
            "Unrecognized encrypted backup envelope header.",
        ));
    }
    envelope.kdf_params.validate()?;
    if envelope.chunks.is_empty()
        || envelope.chunks.len() > MAX_BACKUP_CHUNKS
        || envelope.chunk_count as usize != envelope.chunks.len()
    {
        return Err(AppError::new(
            ErrorCode::BackupTampered,
            "Encrypted backup chunk metadata is inconsistent.",
        ));
    }

    for (idx, chunk) in envelope.chunks.iter().enumerate() {
        let expect_final = idx + 1 == envelope.chunks.len();
        if chunk.index as usize != idx || chunk.is_final != expect_final {
            return Err(AppError::new(
                ErrorCode::BackupTampered,
                "Encrypted backup chunk sequence is broken or truncated.",
            ));
        }
    }

    // Pre-KDF integrity verification to reject tampered envelopes cheaply
    let computed = compute_manifest_hash(
        &envelope.backup_id,
        envelope.schema_version,
        &envelope.salt_b64,
        &envelope.chunks,
    );
    let manifest_ok: bool = computed
        .as_bytes()
        .ct_eq(envelope.manifest_sha256_hex.as_bytes())
        .into();
    if !manifest_ok {
        return Err(AppError::new(
            ErrorCode::BackupTampered,
            "The backup envelope checksum failed before decryption.",
        ));
    }

    let salt = B64
        .decode(&envelope.salt_b64)
        .map_err(|_| AppError::new(ErrorCode::BackupTampered, "Corrupted backup salt."))?;
    let key = derive_key_argon2id(passphrase.as_bytes(), &salt, envelope.kdf_params)?;
    let cipher = XChaCha20Poly1305::new(key.as_ref().into());

    let mut plaintext = Zeroizing::new(Vec::new());
    for chunk in &envelope.chunks {
        let nonce_bytes = B64
            .decode(&chunk.nonce_b64)
            .map_err(|_| AppError::new(ErrorCode::BackupTampered, "Corrupted chunk nonce."))?;
        let ct = B64
            .decode(&chunk.ciphertext_b64)
            .map_err(|_| AppError::new(ErrorCode::BackupTampered, "Corrupted chunk data."))?;
        if nonce_bytes.len() != 24 {
            return Err(AppError::new(
                ErrorCode::BackupTampered,
                "Invalid chunk nonce length.",
            ));
        }
        let nonce = XNonce::from_slice(&nonce_bytes);
        let aad = chunk_aad(
            &envelope.backup_id,
            envelope.schema_version,
            chunk.index,
            chunk.is_final,
        );
        let part = Zeroizing::new(
            cipher
                .decrypt(nonce, Payload { msg: &ct, aad: &aad })
                .map_err(|_| {
                    AppError::new(
                        ErrorCode::BackupTampered,
                        "Backup decryption failed — wrong passphrase or modified chunk.",
                    )
                })?,
        );
        plaintext.extend_from_slice(&part);
    }

    Ok(plaintext)
}
