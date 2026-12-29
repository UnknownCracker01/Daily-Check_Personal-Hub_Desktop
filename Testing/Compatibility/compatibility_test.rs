use daily_check_error::ErrorCode;
use daily_check_security::crypto::backup_envelope::{decrypt_backup_envelope, encrypt_backup_bytes};
use daily_check_security::crypto::kdf::KdfParams;
use daily_check_setter::{inspect_backup_json, migrate_backup_json, MigrationDirection, CURRENT_SCHEMA_VERSION};
use serde_json::json;

#[test]
fn setter_upgrades_v1_legacy_daily_logs_and_hours_to_v3() {
    let v1_backup = json!({
        "schema_version": 1,
        "exported_at": "2025-06-01T10:00:00Z",
        "data": {
            "settings": { "theme": "fluent-warm-light" },
            "tasks": [{
                "id": "t1",
                "task_name": "Legacy task",
                "estimated_hours": 2.5,
                "actual_hours": 1.0
            }],
            "skills": [{
                "id": "s1",
                "skill_name": "SQL",
                "total_hours": 4.0
            }],
            "daily_logs": [{
                "id": "d1",
                "entry_date": "2025-06-01",
                "log_text": "Studied indexing"
            }]
        }
    });
    let bytes = serde_json::to_vec(&v1_backup).unwrap();

    let preview = inspect_backup_json(&bytes).unwrap();
    assert_eq!(preview.direction, MigrationDirection::Upgrade);
    assert_eq!(preview.source_version, 1);
    assert_eq!(preview.target_version, CURRENT_SCHEMA_VERSION);
    assert!(preview.requires_confirmation);

    // Must refuse migration without explicit user confirmation
    assert_eq!(
        migrate_backup_json(&bytes, false, true).unwrap_err().code,
        ErrorCode::MigrationConfirmationRequired
    );

    let res = migrate_backup_json(&bytes, true, true).unwrap();
    assert_eq!(res.migrated_payload["schema_version"].as_u64(), Some(3));
    assert_eq!(res.migrated_payload["data"]["tasks"][0]["estimated_minutes"].as_i64(), Some(150));
    assert_eq!(res.migrated_payload["data"]["tasks"][0]["actual_minutes"].as_i64(), Some(60));
    assert_eq!(res.migrated_payload["data"]["skills"][0]["total_minutes"].as_i64(), Some(240));
    assert_eq!(
        res.migrated_payload["data"]["diary_entries"][0]["narrative"].as_str(),
        Some("Studied indexing")
    );
}

#[test]
fn setter_downgrades_future_v4_schema_reporting_removed_fields_and_collections() {
    let v4_backup = json!({
        "schema_version": 4,
        "exported_at": "2027-02-01T12:00:00Z",
        "data": {
            "settings": {},
            "dropdown_options": [],
            "skills": [],
            "tasks": [{
                "id": "t4",
                "task_name": "Future task",
                "estimated_minutes": 45,
                "future_ai_confidence_v4": 99
            }],
            "learning_history": [],
            "diary_entries": [],
            "calendar_events": [],
            "weekly_plans": [],
            "monthly_plans": [],
            "roadmaps": [],
            "rubric_evaluations": [],
            "periodic_reviews": [],
            "quantum_habits_v4": [{ "id": "q1" }]
        }
    });
    let bytes = serde_json::to_vec(&v4_backup).unwrap();

    let preview = inspect_backup_json(&bytes).unwrap();
    assert_eq!(preview.direction, MigrationDirection::Downgrade);
    assert!(preview.requires_confirmation);
    assert!(preview
        .collection_diffs
        .iter()
        .any(|d| d.collection == "quantum_habits_v4"));

    let res = migrate_backup_json(&bytes, true, true).unwrap();
    assert_eq!(res.migrated_payload["schema_version"].as_u64(), Some(3));
    assert!(res.notes.iter().any(|n| n.contains("quantum_habits_v4")));
    assert!(res.notes.iter().any(|n| n.contains("future_ai_confidence_v4")));
    assert!(res.migrated_payload["data"].get("quantum_habits_v4").is_none());
}

#[test]
fn chunked_xchacha20_poly1305_backup_envelope_rejects_tampering() {
    let payload = vec![b'A'; 150_000]; // Spans 3 x 64 KiB chunks
    let mut env = encrypt_backup_bytes(
        &payload,
        "backup-secret-pass",
        CURRENT_SCHEMA_VERSION,
        "2026-12-28T00:00:00Z".into(),
        KdfParams::test_fast(),
    )
    .unwrap();
    assert_eq!(env.chunks.len(), 3);

    let decrypted = decrypt_backup_envelope(&env, "backup-secret-pass").unwrap();
    assert_eq!(&decrypted[..], &payload[..]);

    // Wrong passphrase fails
    assert_eq!(
        decrypt_backup_envelope(&env, "wrong-pass").unwrap_err().code,
        ErrorCode::BackupTampered
    );

    // Tampering a chunk is rejected pre-KDF by manifest digest check
    env.chunks[1].ciphertext_b64.push('A');
    assert_eq!(
        decrypt_backup_envelope(&env, "backup-secret-pass").unwrap_err().code,
        ErrorCode::BackupTampered
    );
}

#[test]
fn showcase_3month_internship_backup_validates_and_restores_cleanly() {
    use daily_check_database::{backup::restore_backup, WorkspaceDb};
    use daily_check_security::crypto::vault::MasterKey;
    use daily_check_security::middleware::write_freeze::WriteFreezeCoordinator;
    use std::fs;
    use std::path::Path;
    use tempfile::TempDir;

    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("Docs/Dev/showcase-3month-internship-demo.json");
    let raw = fs::read(&path).expect("showcase JSON backup should exist");

    let preview = inspect_backup_json(&raw).expect("Setter inspect must accept showcase JSON");
    assert_eq!(preview.direction, MigrationDirection::SameVersion);
    assert_eq!(preview.source_version, CURRENT_SCHEMA_VERSION);
    assert!(!preview.requires_confirmation);
    assert!(preview.collection_diffs.is_empty(), "Unexpected diffs: {:?}", preview.collection_diffs);

    // Full SQLCipher transactional restore verifying 0 FK violations
    let td = TempDir::new().unwrap();
    let mk = MasterKey::from_bytes([42u8; 32]);
    let mut db = WorkspaceDb::open_encrypted(td.path(), &mk).unwrap();
    let freeze = WriteFreezeCoordinator::new();
    let res = restore_backup(&mut db, &freeze, &raw, None, true, true, true)
        .expect("Full backup restore of showcase JSON must succeed");
    assert!(res.restored_records >= 250, "Expected rich 90-day showcase dataset, got {}", res.restored_records);
    let (_cipher, qc_ok, fk_ok) = db.verify_health().unwrap();
    assert!(qc_ok);
    assert!(fk_ok);

    // Assert realistic human-like status mix + custom vs preset dropdown options
    let parsed: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    let opts = parsed["data"]["dropdown_options"].as_array().unwrap();
    let custom_count = opts.iter().filter(|o| o["is_preset"].as_i64() == Some(0)).count();
    let preset_count = opts.iter().filter(|o| o["is_preset"].as_i64() == Some(1)).count();
    let disabled_preset_count = opts
        .iter()
        .filter(|o| o["is_preset"].as_i64() == Some(1) && o["is_active"].as_i64() == Some(0))
        .count();
    assert!(custom_count >= 10, "Expected multiple custom dropdown options, got {custom_count}");
    assert!(preset_count >= 80, "Expected complete default presets, got {preset_count}");
    assert!(disabled_preset_count >= 1, "Expected at least one disabled preset option");

    let tasks = parsed["data"]["tasks"].as_array().unwrap();
    let statuses: std::collections::BTreeSet<&str> = tasks
        .iter()
        .filter_map(|t| t["status"].as_str())
        .collect();
    for needed in ["Completed", "In Progress", "On Hold", "Not Started"] {
        assert!(statuses.contains(needed), "Missing realistic status {needed} in showcase tasks");
    }
    let overdue_count = tasks
        .iter()
        .filter(|t| {
            let st = t["status"].as_str().unwrap_or("");
            let done = matches!(st, "Completed" | "Done" | "Submitted");
            !done
                && t["due_date"]
                    .as_str()
                    .is_some_and(|d| d < "2026-12-29")
        })
        .count();
    assert!(overdue_count >= 2, "Expected realistic overdue tasks, got {overdue_count}");
}
