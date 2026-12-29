pub mod backup;
pub mod migrations;
pub mod registry;
pub mod seeders;
pub mod undo;

use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::crypto::fs_guard::{
    enforce_private_file_mode_0600, ensure_private_dir_0700, refuse_symlink,
};
use daily_check_security::crypto::vault::MasterKey;
use rusqlite::{params, Connection};
use std::path::{Path, PathBuf};

pub const DB_FILENAME: &str = "workspace.db";
pub const VAULT_HEADER_FILENAME: &str = "workspace.vault.json";

pub struct WorkspaceDb {
    conn: Connection,
    db_path: PathBuf,
    cipher_version: String,
}

impl WorkspaceDb {
    /// Opens (or creates) an encrypted SQLCipher database with strict 0700/0600 permissions,
    /// symlink refusal, WAL mode, FULL sync, foreign keys, memory security, and quick_check.
    pub fn open_encrypted(dir: &Path, master_key: &MasterKey) -> AppResult<Self> {
        ensure_private_dir_0700(dir)?;
        let db_path = dir.join(DB_FILENAME);
        refuse_symlink(&db_path)?;
        refuse_symlink(&dir.join(format!("{DB_FILENAME}-wal")))?;
        refuse_symlink(&dir.join(format!("{DB_FILENAME}-shm")))?;

        let conn = Connection::open(&db_path).map_err(|e| {
            AppError::new(ErrorCode::DatabaseError, "Failed to open encrypted workspace database.")
                .with_internal(e.to_string())
        })?;

        let hex_key = master_key.to_sqlcipher_hex_key();
        // Raw 256-bit key in SQLCipher x'...' format
        conn.execute_batch(&format!(
            "PRAGMA key = \"x'{}'\";
             PRAGMA cipher_memory_security = ON;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
            hex_key.as_str()
        ))
        .map_err(|e| {
            AppError::new(
                ErrorCode::EncryptionError,
                "Failed to unlock SQLCipher database with master key.",
            )
            .with_internal(e.to_string())
        })?;

        // Fail closed if SQLCipher is not genuinely active
        let cipher_version: String = conn
            .query_row("PRAGMA cipher_version;", [], |row| row.get(0))
            .unwrap_or_default();
        if cipher_version.trim().is_empty() {
            return Err(AppError::new(
                ErrorCode::CipherUnavailable,
                "SQLCipher encryption engine is not active in this runtime.",
            ));
        }

        // Verify key & header readability immediately
        let quick_check: String = conn
            .query_row("PRAGMA quick_check(1);", [], |row| row.get(0))
            .map_err(|e| {
                AppError::new(
                    ErrorCode::EncryptionError,
                    "Database integrity or encryption key verification failed.",
                )
                .with_internal(e.to_string())
            })?;
        if quick_check != "ok" {
            return Err(AppError::new(
                ErrorCode::DatabaseError,
                format!("Database quick check reported: {quick_check}"),
            ));
        }

        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = FULL;
             PRAGMA temp_store = MEMORY;",
        )
        .map_err(|e| {
            AppError::new(ErrorCode::DatabaseError, "Failed to configure WAL/synchronous pragmas.")
                .with_internal(e.to_string())
        })?;

        enforce_private_file_mode_0600(&db_path)?;

        let db = Self {
            conn,
            db_path,
            cipher_version,
        };
        migrations::run_migrations(&db.conn)?;
        Ok(db)
    }

    pub fn conn(&self) -> &Connection {
        &self.conn
    }

    pub fn conn_mut(&mut self) -> &mut Connection {
        &mut self.conn
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    pub fn cipher_version(&self) -> &str {
        &self.cipher_version
    }

    pub fn verify_health(&self) -> AppResult<(String, bool, bool)> {
        let qc: String = self
            .conn
            .query_row("PRAGMA quick_check(1);", [], |row| row.get(0))
            .map_err(|e| {
                AppError::new(ErrorCode::DatabaseError, "Health check failed.")
                    .with_internal(e.to_string())
            })?;
        let fk_violations: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check;", [], |row| {
                row.get(0)
            })
            .unwrap_or(1);
        Ok((self.cipher_version.clone(), qc == "ok", fk_violations == 0))
    }

    pub fn wal_checkpoint_full(&self) -> AppResult<()> {
        self.conn
            .execute_batch("PRAGMA wal_checkpoint(FULL);")
            .map_err(|e| {
                AppError::new(ErrorCode::DatabaseError, "WAL checkpoint failed.")
                    .with_internal(e.to_string())
            })
    }

    pub fn get_meta(&self, key: &str) -> AppResult<Option<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT value FROM workspace_meta WHERE key = ?1")
            .map_err(db_err)?;
        let mut rows = stmt.query(params![key]).map_err(db_err)?;
        if let Some(row) = rows.next().map_err(db_err)? {
            Ok(Some(row.get(0).map_err(db_err)?))
        } else {
            Ok(None)
        }
    }

    pub fn set_meta(&self, key: &str, value: &str, updated_at: &str) -> AppResult<()> {
        self.conn
            .execute(
                "INSERT INTO workspace_meta (key, value, updated_at)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![key, value, updated_at],
            )
            .map_err(db_err)?;
        Ok(())
    }
}

pub fn db_err(e: rusqlite::Error) -> AppError {
    AppError::new(ErrorCode::DatabaseError, "A local database error occurred.")
        .with_internal(e.to_string())
}

pub fn now_iso_utc() -> String {
    jiff::Timestamp::now().to_string()
}

pub fn today_civil_date() -> String {
    jiff::Zoned::now().date().to_string()
}
