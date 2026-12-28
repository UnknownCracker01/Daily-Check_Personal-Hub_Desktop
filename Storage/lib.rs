pub mod zip_archive;

use crate::zip_archive::{read_zip_verified, write_zip_store, ZipEntry};
use base64::Engine as _;
use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::crypto::fs_guard::{
    enforce_private_file_mode_0600, ensure_private_dir_0700, refuse_symlink, write_private_file_0600,
};
use daily_check_security::middleware::write_freeze::WriteFreezeCoordinator;
use daily_check_security::validators::evidence::{
    is_valid_evidence_uuid, parse_storage_uri, sanitize_display_filename,
    validate_evidence_extension_and_magic, MAX_EVIDENCE_FILE_BYTES, STORAGE_URI_PREFIX,
};
use daily_check_security::validators::url_path::validate_safe_path;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub const STORAGE_DIR_NAME: &str = "storage";
pub const STORAGE_FILES_SUBDIR: &str = "files";
const MAX_TEXT_PREVIEW_BYTES: usize = 128 * 1024;
const MAX_IMAGE_DATA_URL_BYTES: usize = 1200 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvidenceFileMeta {
    pub id: String,
    pub uri: String,
    pub stored_filename: String,
    pub display_name: String,
    pub extension: String,
    pub mime_type: String,
    pub size_bytes: u64,
    pub sha256_hex: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvidencePreviewResult {
    pub meta: EvidenceFileMeta,
    pub preview_kind: String, // "text" | "image" | "document"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    pub can_open_external: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageLinkStatus {
    pub stored_file_count: usize,
    pub total_bytes: u64,
    pub linked_skills: usize,
    pub linked_learning: usize,
    pub linked_rubrics: usize,
    pub total_links: usize,
    pub missing_file_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageZipManifest {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub files: Vec<EvidenceFileMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageZipExportResult {
    pub exported_files: usize,
    pub total_bytes: u64,
    pub exported_at: String,
    pub dest_path: String,
    pub link_status: StorageLinkStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageZipImportResult {
    pub imported_files: usize,
    pub total_bytes: u64,
    pub link_status: StorageLinkStatus,
}

fn db_err(e: rusqlite::Error) -> AppError {
    AppError::new(ErrorCode::DatabaseError, "Local evidence storage database operation failed.")
        .with_internal(e.to_string())
}

fn now_iso_utc() -> String {
    jiff::Timestamp::now().to_string()
}

pub fn storage_files_dir(workspace_dir: &Path) -> AppResult<PathBuf> {
    let storage_root = workspace_dir.join(STORAGE_DIR_NAME);
    ensure_private_dir_0700(&storage_root)?;
    let files_dir = storage_root.join(STORAGE_FILES_SUBDIR);
    ensure_private_dir_0700(&files_dir)?;
    Ok(files_dir)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    hex::encode(digest)
}

fn map_meta_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<EvidenceFileMeta> {
    let id: String = r.get(0)?;
    Ok(EvidenceFileMeta {
        uri: format!("{STORAGE_URI_PREFIX}{id}"),
        id,
        stored_filename: r.get(1)?,
        display_name: r.get(2)?,
        extension: r.get(3)?,
        mime_type: r.get(4)?,
        size_bytes: r.get::<_, i64>(5)?.max(0) as u64,
        sha256_hex: r.get(6)?,
        created_at: r.get(7)?,
    })
}

pub fn list_evidence_files(conn: &Connection) -> AppResult<Vec<EvidenceFileMeta>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, stored_filename, display_name, extension, mime_type, size_bytes, sha256_hex, created_at
             FROM evidence_files ORDER BY created_at DESC",
        )
        .map_err(db_err)?;
    let rows = stmt
        .query_map([], map_meta_row)
        .map_err(db_err)?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

pub fn get_evidence_meta(conn: &Connection, file_id: &str) -> AppResult<EvidenceFileMeta> {
    if !is_valid_evidence_uuid(file_id) {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            "Evidence file identifier is invalid.",
        ));
    }
    conn.query_row(
        "SELECT id, stored_filename, display_name, extension, mime_type, size_bytes, sha256_hex, created_at
         FROM evidence_files WHERE id = ?1",
        params![file_id],
        map_meta_row,
    )
    .map_err(|_| AppError::new(ErrorCode::NotFound, "Attached evidence file was not found in local storage."))
}

/// Validates and stores raw bytes inside `<workspace_dir>/storage/files/<uuid>.<ext>`
/// with private `0700`/`0600` permissions and records the SHA-256 integrity digest in SQLite.
pub fn attach_bytes(
    conn: &Connection,
    workspace_dir: &Path,
    original_filename: &str,
    bytes: &[u8],
) -> AppResult<EvidenceFileMeta> {
    let (display_name, ext) = sanitize_display_filename(original_filename)?;
    let mime_type = validate_evidence_extension_and_magic(&ext, bytes)?;
    let digest = sha256_hex(bytes);
    let id = Uuid::now_v7().to_string();
    let stored_filename = format!("{id}.{ext}");
    let files_dir = storage_files_dir(workspace_dir)?;
    let dest = files_dir.join(&stored_filename);
    write_private_file_0600(&dest, bytes)?;

    let created_at = now_iso_utc();
    conn.execute(
        "INSERT INTO evidence_files
         (id, stored_filename, display_name, extension, mime_type, size_bytes, sha256_hex, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            id,
            stored_filename,
            display_name,
            ext,
            mime_type,
            bytes.len() as i64,
            digest,
            created_at
        ],
    )
    .map_err(|e| {
        let _ = fs::remove_file(&dest);
        db_err(e)
    })?;

    Ok(EvidenceFileMeta {
        uri: format!("{STORAGE_URI_PREFIX}{id}"),
        id,
        stored_filename,
        display_name,
        extension: ext,
        mime_type: mime_type.to_string(),
        size_bytes: bytes.len() as u64,
        sha256_hex: digest,
        created_at,
    })
}

/// Safely attaches a user-selected local file path after refusing symlinks,
/// traversal, non-regular files, oversized files (>25 MiB), and bad extensions/magic headers.
pub fn attach_local_file(
    conn: &Connection,
    workspace_dir: &Path,
    source_path: &Path,
) -> AppResult<EvidenceFileMeta> {
    let safe_path = validate_safe_path(source_path)?;
    refuse_symlink(&safe_path)?;
    let meta = fs::symlink_metadata(&safe_path).map_err(|e| {
        AppError::new(ErrorCode::InvalidPath, "Selected evidence file could not be accessed.")
            .with_internal(e.to_string())
    })?;
    if !meta.file_type().is_file() {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            "Only regular local files can be attached as evidence.",
        ));
    }
    if meta.len() == 0 {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "Selected evidence file is empty.",
        ));
    }
    if meta.len() > MAX_EVIDENCE_FILE_BYTES {
        return Err(AppError::new(
            ErrorCode::FileTooLarge,
            format!(
                "Selected file exceeds the {} MiB maximum limit.",
                MAX_EVIDENCE_FILE_BYTES / (1024 * 1024)
            ),
        ));
    }

    let file = File::open(&safe_path).map_err(|e| {
        AppError::new(ErrorCode::InvalidPath, "Could not open selected evidence file.")
            .with_internal(e.to_string())
    })?;
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_EVIDENCE_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| {
            AppError::new(ErrorCode::InvalidPath, "Failed reading selected evidence file.")
                .with_internal(e.to_string())
        })?;
    if (bytes.len() as u64) > MAX_EVIDENCE_FILE_BYTES {
        return Err(AppError::new(
            ErrorCode::FileTooLarge,
            format!(
                "Selected file exceeds the {} MiB maximum limit.",
                MAX_EVIDENCE_FILE_BYTES / (1024 * 1024)
            ),
        ));
    }

    let orig_name = safe_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("evidence.bin");
    attach_bytes(conn, workspace_dir, orig_name, &bytes)
}

fn read_verified_file_bytes(
    workspace_dir: &Path,
    meta: &EvidenceFileMeta,
) -> AppResult<(PathBuf, Vec<u8>)> {
    let files_dir = storage_files_dir(workspace_dir)?;
    let candidate = files_dir.join(&meta.stored_filename);
    refuse_symlink(&candidate)?;
    if !candidate.exists() {
        return Err(AppError::new(
            ErrorCode::StorageIntegrityFailed,
            format!(
                "Local evidence file '{}' is missing. Import the paired Storage .zip backup to restore it.",
                meta.display_name
            ),
        ));
    }
    let canon_dir = fs::canonicalize(&files_dir).map_err(|e| {
        AppError::new(ErrorCode::InvalidPath, "Could not verify local storage directory.")
            .with_internal(e.to_string())
    })?;
    let canon_file = fs::canonicalize(&candidate).map_err(|e| {
        AppError::new(ErrorCode::InvalidPath, "Could not verify evidence file path.")
            .with_internal(e.to_string())
    })?;
    if !canon_file.starts_with(&canon_dir) {
        return Err(AppError::new(
            ErrorCode::InvalidPath,
            "Refusing to open evidence file outside private workspace storage.",
        ));
    }
    enforce_private_file_mode_0600(&canon_file)?;
    let bytes = fs::read(&canon_file).map_err(|e| {
        AppError::new(ErrorCode::StorageIntegrityFailed, "Failed to read stored evidence file.")
            .with_internal(e.to_string())
    })?;
    let actual_sha = sha256_hex(&bytes);
    if actual_sha != meta.sha256_hex {
        return Err(AppError::new(
            ErrorCode::StorageIntegrityFailed,
            format!(
                "SHA-256 integrity mismatch for '{}'. The file appears modified or corrupted.",
                meta.display_name
            ),
        ));
    }
    Ok((canon_file, bytes))
}

/// Resolves and verifies the on-disk path for Electron Main `shell.openPath`.
/// Never send this path to the Renderer process.
pub fn resolve_verified_open_path(
    conn: &Connection,
    workspace_dir: &Path,
    file_id: &str,
) -> AppResult<PathBuf> {
    let meta = get_evidence_meta(conn, file_id)?;
    let (path, _bytes) = read_verified_file_bytes(workspace_dir, &meta)?;
    Ok(path)
}

pub fn preview_evidence_file(
    conn: &Connection,
    workspace_dir: &Path,
    file_id: &str,
) -> AppResult<EvidencePreviewResult> {
    let meta = get_evidence_meta(conn, file_id)?;
    let (_path, bytes) = read_verified_file_bytes(workspace_dir, &meta)?;

    match meta.extension.as_str() {
        "txt" | "md" => {
            let truncated = &bytes[..bytes.len().min(MAX_TEXT_PREVIEW_BYTES)];
            let text = String::from_utf8_lossy(truncated).to_string();
            Ok(EvidencePreviewResult {
                meta,
                preview_kind: "text".to_string(),
                text_content: Some(text),
                data_url: None,
                can_open_external: true,
            })
        }
        "png" | "jpg" | "jpeg" | "webp" if bytes.len() <= MAX_IMAGE_DATA_URL_BYTES => {
            let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
            let data_url = format!("data:{};base64,{b64}", meta.mime_type);
            Ok(EvidencePreviewResult {
                meta,
                preview_kind: "image".to_string(),
                text_content: None,
                data_url: Some(data_url),
                can_open_external: true,
            })
        }
        _ => Ok(EvidencePreviewResult {
            meta,
            preview_kind: "document".to_string(),
            text_content: None,
            data_url: None,
            can_open_external: true,
        }),
    }
}

pub fn count_evidence_references(conn: &Connection, file_id: &str) -> i64 {
    let uri = format!("{STORAGE_URI_PREFIX}{file_id}");
    let like_uri = format!("%{uri}%");
    let skills: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM skills WHERE evidence_link = ?1",
            params![uri],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let learning: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM learning_history WHERE evidence_link = ?1",
            params![uri],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let rubrics: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM rubric_evaluations WHERE level_statuses_json LIKE ?1",
            params![like_uri],
            |r| r.get(0),
        )
        .unwrap_or(0);
    skills + learning + rubrics
}

pub fn delete_evidence_file(
    conn: &Connection,
    workspace_dir: &Path,
    file_id: &str,
    clear_references: bool,
) -> AppResult<()> {
    let meta = get_evidence_meta(conn, file_id)?;
    let refs = count_evidence_references(conn, file_id);
    if refs > 0 && !clear_references {
        return Err(AppError::new(
            ErrorCode::Conflict,
            format!(
                "This file is still linked to {refs} record(s). Remove the link first or confirm clearing references."
            ),
        ));
    }

    let uri = format!("{STORAGE_URI_PREFIX}{file_id}");
    if clear_references {
        conn.execute(
            "UPDATE skills SET evidence_link = '' WHERE evidence_link = ?1",
            params![uri],
        )
        .map_err(db_err)?;
        conn.execute(
            "UPDATE learning_history SET evidence_link = '' WHERE evidence_link = ?1",
            params![uri],
        )
        .map_err(db_err)?;
        let like_uri = format!("%{uri}%");
        let rows: Vec<(String, String)> = {
            let mut stmt = conn
                .prepare("SELECT id, level_statuses_json FROM rubric_evaluations WHERE level_statuses_json LIKE ?1")
                .map_err(db_err)?;
            let mapped = stmt
                .query_map(params![like_uri], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(db_err)?;
            mapped.filter_map(Result::ok).collect()
        };
        for (rid, raw_json) in rows {
            let cleaned = raw_json.replace(&uri, "");
            conn.execute(
                "UPDATE rubric_evaluations SET level_statuses_json = ?1 WHERE id = ?2",
                params![cleaned, rid],
            )
            .map_err(db_err)?;
        }
    }

    let files_dir = storage_files_dir(workspace_dir)?;
    let path = files_dir.join(&meta.stored_filename);
    if path.exists() {
        refuse_symlink(&path)?;
        let _ = fs::remove_file(&path);
    }
    conn.execute("DELETE FROM evidence_files WHERE id = ?1", params![file_id])
        .map_err(db_err)?;
    Ok(())
}

pub fn compute_storage_link_status(
    conn: &Connection,
    workspace_dir: &Path,
) -> AppResult<StorageLinkStatus> {
    let files = list_evidence_files(conn)?;
    let stored_ids: BTreeSet<String> = files.iter().map(|f| f.id.clone()).collect();
    let total_bytes: u64 = files.iter().map(|f| f.size_bytes).sum();
    let files_dir = storage_files_dir(workspace_dir)?;

    let mut missing: BTreeSet<String> = BTreeSet::new();
    for f in &files {
        if !files_dir.join(&f.stored_filename).exists() {
            missing.insert(f.id.clone());
        }
    }

    let mut linked_skills = 0usize;
    let mut stmt_sk = conn
        .prepare("SELECT evidence_link FROM skills WHERE evidence_link LIKE 'storage://%'")
        .map_err(db_err)?;
    for link in stmt_sk
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(db_err)?
        .filter_map(Result::ok)
    {
        linked_skills += 1;
        if let Some(id) = parse_storage_uri(&link) {
            if !stored_ids.contains(id) {
                missing.insert(id.to_string());
            }
        }
    }

    let mut linked_learning = 0usize;
    let mut stmt_ln = conn
        .prepare("SELECT evidence_link FROM learning_history WHERE evidence_link LIKE 'storage://%'")
        .map_err(db_err)?;
    for link in stmt_ln
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(db_err)?
        .filter_map(Result::ok)
    {
        linked_learning += 1;
        if let Some(id) = parse_storage_uri(&link) {
            if !stored_ids.contains(id) {
                missing.insert(id.to_string());
            }
        }
    }

    let mut linked_rubrics = 0usize;
    let mut stmt_rb = conn
        .prepare("SELECT level_statuses_json FROM rubric_evaluations WHERE level_statuses_json LIKE '%storage://%'")
        .map_err(db_err)?;
    for raw in stmt_rb
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(db_err)?
        .filter_map(Result::ok)
    {
        let mut cursor = raw.as_str();
        while let Some(idx) = cursor.find(STORAGE_URI_PREFIX) {
            let after = &cursor[idx + STORAGE_URI_PREFIX.len()..];
            if after.len() >= 36 && is_valid_evidence_uuid(&after[..36]) {
                linked_rubrics += 1;
                if !stored_ids.contains(&after[..36]) {
                    missing.insert(after[..36].to_string());
                }
                cursor = &after[36..];
            } else {
                cursor = after;
            }
        }
    }

    Ok(StorageLinkStatus {
        stored_file_count: files.len(),
        total_bytes,
        linked_skills,
        linked_learning,
        linked_rubrics,
        total_links: linked_skills + linked_learning + linked_rubrics,
        missing_file_ids: missing.into_iter().collect(),
    })
}

pub fn export_storage_zip_bytes(
    conn: &Connection,
    workspace_dir: &Path,
) -> AppResult<(Vec<u8>, StorageZipManifest)> {
    let files = list_evidence_files(conn)?;
    let exported_at = now_iso_utc();
    let mut entries = Vec::with_capacity(files.len() + 1);

    for meta in &files {
        let (_path, bytes) = read_verified_file_bytes(workspace_dir, meta)?;
        entries.push(ZipEntry {
            name: format!("files/{}", meta.stored_filename),
            data: bytes,
        });
    }

    let manifest = StorageZipManifest {
        format: "daily-check-storage-zip".to_string(),
        version: 1,
        exported_at,
        files,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| {
        AppError::new(ErrorCode::InternalError, "Failed to serialize storage manifest.")
            .with_internal(e.to_string())
    })?;
    entries.insert(
        0,
        ZipEntry {
            name: "manifest.json".to_string(),
            data: manifest_bytes,
        },
    );

    let zip_bytes = write_zip_store(&entries)?;
    Ok((zip_bytes, manifest))
}

pub fn export_storage_zip(
    conn: &Connection,
    workspace_dir: &Path,
    freeze: &WriteFreezeCoordinator,
    ask_first_confirmed: bool,
    dest_path: &Path,
) -> AppResult<StorageZipExportResult> {
    if !ask_first_confirmed {
        return Err(AppError::new(
            ErrorCode::BackupConfirmationRequired,
            "Confirm the backup prompt before exporting your Evidence Storage ZIP archive.",
        ));
    }
    let safe_dest = validate_safe_path(dest_path)?;
    let now = now_iso_utc();
    let _lease = freeze.acquire_lease("Exporting evidence storage ZIP archive", now)?;

    let (zip_bytes, manifest) = export_storage_zip_bytes(conn, workspace_dir)?;
    write_private_file_0600(&safe_dest, &zip_bytes)?;
    let link_status = compute_storage_link_status(conn, workspace_dir)?;

    Ok(StorageZipExportResult {
        exported_files: manifest.files.len(),
        total_bytes: zip_bytes.len() as u64,
        exported_at: manifest.exported_at,
        dest_path: safe_dest.to_string_lossy().to_string(),
        link_status,
    })
}

pub fn import_storage_zip_bytes(
    conn: &mut Connection,
    workspace_dir: &Path,
    zip_bytes: &[u8],
) -> AppResult<StorageZipImportResult> {
    let entries = read_zip_verified(zip_bytes)?;
    let manifest_entry = entries
        .iter()
        .find(|e| e.name == "manifest.json")
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::StorageIntegrityFailed,
                "Storage ZIP archive is missing manifest.json.",
            )
        })?;
    let manifest: StorageZipManifest = serde_json::from_slice(&manifest_entry.data).map_err(|e| {
        AppError::new(
            ErrorCode::StorageIntegrityFailed,
            "Storage ZIP manifest.json is malformed.",
        )
        .with_internal(e.to_string())
    })?;
    if manifest.format != "daily-check-storage-zip" {
        return Err(AppError::new(
            ErrorCode::StorageIntegrityFailed,
            "Selected ZIP archive is not a Daily Check Evidence Storage backup.",
        ));
    }

    let files_dir = storage_files_dir(workspace_dir)?;
    let tx = conn.transaction().map_err(db_err)?;
    let mut imported_files = 0usize;
    let mut total_bytes: u64 = 0;

    for meta in &manifest.files {
        if !is_valid_evidence_uuid(&meta.id) {
            return Err(AppError::new(
                ErrorCode::InvalidPath,
                "Storage manifest contains an invalid file UUID.",
            ));
        }
        let expected_stored = format!("{}.{}", meta.id, meta.extension.to_ascii_lowercase());
        if meta.stored_filename != expected_stored {
            return Err(AppError::new(
                ErrorCode::InvalidPath,
                "Storage manifest filename does not match its safe UUID identifier.",
            ));
        }
        let rel = format!("files/{expected_stored}");
        let entry = entries.iter().find(|e| e.name == rel).ok_or_else(|| {
            AppError::new(
                ErrorCode::StorageIntegrityFailed,
                format!("Storage ZIP is missing file entry '{rel}'."),
            )
        })?;
        let mime = validate_evidence_extension_and_magic(&meta.extension, &entry.data)?;
        let digest = sha256_hex(&entry.data);
        if digest != meta.sha256_hex {
            return Err(AppError::new(
                ErrorCode::StorageIntegrityFailed,
                format!("SHA-256 verification failed while importing '{}'.", meta.display_name),
            ));
        }

        let (safe_display, _) = sanitize_display_filename(&meta.display_name)?;
        let dest = files_dir.join(&expected_stored);
        write_private_file_0600(&dest, &entry.data)?;

        tx.execute(
            "INSERT OR REPLACE INTO evidence_files
             (id, stored_filename, display_name, extension, mime_type, size_bytes, sha256_hex, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                meta.id,
                expected_stored,
                safe_display,
                meta.extension.to_ascii_lowercase(),
                mime,
                entry.data.len() as i64,
                digest,
                meta.created_at
            ],
        )
        .map_err(db_err)?;
        imported_files += 1;
        total_bytes = total_bytes.saturating_add(entry.data.len() as u64);
    }

    tx.commit().map_err(db_err)?;
    let link_status = compute_storage_link_status(conn, workspace_dir)?;
    Ok(StorageZipImportResult {
        imported_files,
        total_bytes,
        link_status,
    })
}

pub fn import_storage_zip(
    conn: &mut Connection,
    workspace_dir: &Path,
    freeze: &WriteFreezeCoordinator,
    ask_first_confirmed: bool,
    source_path: &Path,
) -> AppResult<StorageZipImportResult> {
    if !ask_first_confirmed {
        return Err(AppError::new(
            ErrorCode::BackupConfirmationRequired,
            "Confirm the restore prompt before importing an Evidence Storage ZIP archive.",
        ));
    }
    let safe_src = validate_safe_path(source_path)?;
    refuse_symlink(&safe_src)?;
    let now = now_iso_utc();
    let _lease = freeze.acquire_lease("Importing evidence storage ZIP archive", now)?;
    let bytes = fs::read(&safe_src).map_err(|e| {
        AppError::new(ErrorCode::InvalidPath, "Could not read selected Storage ZIP archive.")
            .with_internal(e.to_string())
    })?;
    import_storage_zip_bytes(conn, workspace_dir, &bytes)
}
