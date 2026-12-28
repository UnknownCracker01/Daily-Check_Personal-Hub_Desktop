use daily_check_error::{AppError, AppResult, ErrorCode};
use rand::rngs::OsRng;
use rand::RngCore;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const RAW_SECRET_LEN: usize = 20;
const CHECKSUM_LEN: usize = 2;
const TOTAL_LEN: usize = RAW_SECRET_LEN + CHECKSUM_LEN; // 22 bytes = 176 bits -> 36 base32 chars (9 groups of 4)

pub fn generate_recovery_key() -> Zeroizing<String> {
    let mut secret = Zeroizing::new([0u8; RAW_SECRET_LEN]);
    OsRng.fill_bytes(secret.as_mut());
    encode_with_checksum(&secret)
}

pub fn encode_with_checksum(secret: &[u8; RAW_SECRET_LEN]) -> Zeroizing<String> {
    let hash = Sha256::digest(secret);
    let mut combined = Zeroizing::new([0u8; TOTAL_LEN]);
    combined[..RAW_SECRET_LEN].copy_from_slice(secret);
    combined[RAW_SECRET_LEN..].copy_from_slice(&hash[..CHECKSUM_LEN]);

    let encoded = base32_encode(combined.as_ref());
    let mut grouped = String::with_capacity(encoded.len() + 10);
    for (idx, ch) in encoded.chars().enumerate() {
        if idx > 0 && idx % 4 == 0 {
            grouped.push('-');
        }
        grouped.push(ch);
    }
    Zeroizing::new(grouped)
}

pub fn verify_and_decode_recovery_key(input: &str) -> AppResult<Zeroizing<[u8; RAW_SECRET_LEN]>> {
    let cleaned: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();

    let decoded = base32_decode(&cleaned).map_err(|_| {
        AppError::new(
            ErrorCode::InvalidRecoveryKey,
            "The Recovery Key contains invalid characters or length.",
        )
    })?;

    if decoded.len() != TOTAL_LEN {
        return Err(AppError::new(
            ErrorCode::InvalidRecoveryKey,
            "The Recovery Key length does not match the expected format.",
        ));
    }

    let expected_hash = Sha256::digest(&decoded[..RAW_SECRET_LEN]);
    let eq: bool = decoded[RAW_SECRET_LEN..].ct_eq(&expected_hash[..CHECKSUM_LEN]).into();
    if !eq {
        return Err(AppError::new(
            ErrorCode::InvalidRecoveryKey,
            "The Recovery Key checksum did not match. Double-check every character.",
        ));
    }

    let mut out = Zeroizing::new([0u8; RAW_SECRET_LEN]);
    out.copy_from_slice(&decoded[..RAW_SECRET_LEN]);
    Ok(out)
}

fn base32_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() * 8 + 4) / 5);
    let mut buffer: u32 = 0;
    let mut bits_left: u32 = 0;

    for &b in data {
        buffer = (buffer << 8) | (b as u32);
        bits_left += 8;
        while bits_left >= 5 {
            bits_left -= 5;
            let idx = ((buffer >> bits_left) & 0x1F) as usize;
            out.push(ALPHABET[idx] as char);
        }
    }
    if bits_left > 0 {
        let idx = ((buffer << (5 - bits_left)) & 0x1F) as usize;
        out.push(ALPHABET[idx] as char);
    }
    out
}

fn base32_decode(encoded: &str) -> Result<Zeroizing<Vec<u8>>, ()> {
    let mut out = Zeroizing::new(Vec::with_capacity(encoded.len() * 5 / 8));
    let mut buffer: u32 = 0;
    let mut bits_left: u32 = 0;

    for b in encoded.bytes() {
        let val = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'2'..=b'7' => (b - b'2' + 26) as u32,
            _ => return Err(()),
        };
        buffer = (buffer << 5) | val;
        bits_left += 5;
        if bits_left >= 8 {
            bits_left -= 8;
            out.push(((buffer >> bits_left) & 0xFF) as u8);
        }
    }
    Ok(out)
}
