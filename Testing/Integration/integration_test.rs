use daily_check_backend::controllers::{AppState, IpcRequest, IpcResponse, MasterController};
use daily_check_backend::ipc_loop::run_framed_ipc_loop;
use daily_check_error::ErrorCode;
use daily_check_security::crypto::kdf::KdfParams;
use daily_check_security::keyring::MockKeyringBackend;
use serde_json::json;
use std::sync::Arc;
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[tokio::test]
async fn end_to_end_framed_ipc_and_write_freeze_enforcement() {
    let dir = TempDir::new().unwrap();
    let state = AppState::with_test_overrides(
        dir.path().to_path_buf(),
        KdfParams::test_fast(),
        Arc::new(MockKeyringBackend::new()),
    );
    let freeze = state.write_freeze.clone();
    let ctrl = MasterController::new(state);

    // Run real framed stdin/stdout IPC over in-memory duplex pipes
    let (mut client_w, server_r) = tokio::io::duplex(64 * 1024);
    let (server_w, mut client_r) = tokio::io::duplex(64 * 1024);

    let server_task = tokio::spawn(async move {
        let _ = run_framed_ipc_loop(&ctrl, server_r, server_w).await;
    });

    async fn send(w: &mut tokio::io::DuplexStream, r: &mut tokio::io::DuplexStream, req: &IpcRequest) -> IpcResponse {
        let body = serde_json::to_vec(req).unwrap();
        w.write_all(&(body.len() as u32).to_be_bytes()).await.unwrap();
        w.write_all(&body).await.unwrap();
        w.flush().await.unwrap();

        let mut len_buf = [0u8; 4];
        r.read_exact(&mut len_buf).await.unwrap();
        let len = u32::from_be_bytes(len_buf) as usize;
        let mut resp_buf = vec![0u8; len];
        r.read_exact(&mut resp_buf).await.unwrap();
        serde_json::from_slice(&resp_buf).unwrap()
    }

    let created = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "1".into(),
            op: "vault.create".into(),
            payload: json!({
                "workspace_name": "E2E Hub",
                "owner_name": "Tester",
                "passphrase": "e2e-strong-passphrase-123",
                "starter_preset": "OfficeWorker"
            }),
            session_token: None,
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(created.ok);
    let tok = created.issued_session_token.unwrap();

    // Create task normally
    let tk = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "2".into(),
            op: "tasks.create".into(),
            payload: json!({ "task_name": "Verify framed IPC" }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(tk.ok);

    // Engage active Write-Freeze lease -> reads allowed, writes blocked!
    let lease = freeze.acquire_lease("Backup running", "2026-12-28T00:00:00Z").unwrap();

    let read_ok = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "3".into(),
            op: "tasks.list".into(),
            payload: json!({}),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(read_ok.ok);

    let write_blocked = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "4".into(),
            op: "tasks.create".into(),
            payload: json!({ "task_name": "Should fail while frozen" }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(!write_blocked.ok);
    assert_eq!(write_blocked.error.unwrap().code, ErrorCode::WriteFreezeActive);

    // Drop lease -> writes immediately resume
    drop(lease);
    let write_ok = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "5".into(),
            op: "tasks.create".into(),
            payload: json!({ "task_name": "Allowed after freeze" }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(write_ok.ok);

    // Encrypted Ask-First backup export
    let exported = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "6".into(),
            op: "backup.export".into(),
            payload: json!({
                "ask_first_confirmed": true,
                "backup_passphrase": "backup-passphrase-xyz"
            }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(exported.ok);
    assert!(exported.data.unwrap()["encrypted"].as_bool().unwrap());

    drop(client_w);
    let _ = server_task.await;
}

#[tokio::test]
async fn framed_ipc_multi_user_switch_policy_update_and_manual_delete() {
    use daily_check_database::registry::MS_PER_DAY;

    let dir = TempDir::new().unwrap();
    let t0: i64 = 1_760_000_000_000;
    let mut state = AppState::with_test_overrides(
        dir.path().to_path_buf(),
        KdfParams::test_fast(),
        Arc::new(MockKeyringBackend::new()),
    );
    state.set_clock_override_ms(Some(t0));
    let state_arc_ctrl = MasterController::new(state);
    let shared_state = state_arc_ctrl.state.clone();

    let (mut client_w, server_r) = tokio::io::duplex(64 * 1024);
    let (server_w, mut client_r) = tokio::io::duplex(64 * 1024);
    let server_task = tokio::spawn(async move {
        let _ = run_framed_ipc_loop(&state_arc_ctrl, server_r, server_w).await;
    });

    async fn send(w: &mut tokio::io::DuplexStream, r: &mut tokio::io::DuplexStream, req: &IpcRequest) -> IpcResponse {
        let body = serde_json::to_vec(req).unwrap();
        w.write_all(&(body.len() as u32).to_be_bytes()).await.unwrap();
        w.write_all(&body).await.unwrap();
        w.flush().await.unwrap();

        let mut len_buf = [0u8; 4];
        r.read_exact(&mut len_buf).await.unwrap();
        let len = u32::from_be_bytes(len_buf) as usize;
        let mut resp_buf = vec![0u8; len];
        r.read_exact(&mut resp_buf).await.unwrap();
        serde_json::from_slice(&resp_buf).unwrap()
    }

    let u1 = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "u1".into(),
            op: "vault.create".into(),
            payload: json!({
                "workspace_name": "Student Space",
                "owner_name": "StudentA",
                "passphrase": "student-a-passphrase-123",
                "starter_preset": "SchoolStudent"
            }),
            session_token: None,
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(u1.ok);
    let u1_tok = u1.issued_session_token.unwrap();
    let u1_id = u1.data.unwrap()["workspace_id"].as_str().unwrap().to_string();

    // Customize inactivity threshold to 60 days via settings.update -> synced to registry.json
    let upd = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "upd".into(),
            op: "settings.update".into(),
            payload: json!({ "inactivity_delete_days": 60, "auto_delete_enabled": true }),
            session_token: Some(u1_tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(upd.ok);

    // Create second profile on same device
    let u2 = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "u2".into(),
            op: "vault.create".into(),
            payload: json!({
                "workspace_name": "Office Space",
                "owner_name": "WorkerB",
                "passphrase": "worker-b-passphrase-456",
                "starter_preset": "OfficeWorker"
            }),
            session_token: None,
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(u2.ok);
    let u2_tok = u2.issued_session_token.unwrap();
    let u2_id = u2.data.unwrap()["workspace_id"].as_str().unwrap().to_string();

    // Lock WorkerB and advance clock by 50 days -> StudentA (60-day policy) has 10 days left (warning!), WorkerB (90-day policy) has 40 days left
    let _ = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "l2".into(),
            op: "vault.lock".into(),
            payload: json!({}),
            session_token: Some(u2_tok),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;

    shared_state.lock().await.set_clock_override_ms(Some(t0 + 50 * MS_PER_DAY));
    let st = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "st".into(),
            op: "vault.status".into(),
            payload: json!({}),
            session_token: None,
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    let profiles = st.data.unwrap()["profiles"].as_array().unwrap().clone();
    assert_eq!(profiles.len(), 2);
    let p1 = profiles.iter().find(|p| p["workspace_id"] == u1_id).unwrap();
    assert_eq!(p1["days_remaining"].as_i64(), Some(10));
    assert_eq!(p1["inactivity_warning"].as_bool(), Some(true));

    // Manual delete of WorkerB MUST fail without passphrase/recovery_key
    let del_no_auth = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "del-b-noauth".into(),
            op: "vault.delete_profile".into(),
            payload: json!({ "workspace_id": u2_id, "confirm_delete": true }),
            session_token: None,
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(!del_no_auth.ok);
    assert_eq!(del_no_auth.error.unwrap().code, ErrorCode::InvalidPassphrase);
    assert!(dir.path().join("workspaces").join(&u2_id).exists());

    // Manual delete with valid passphrase succeeds and removes only WorkerB
    let del = send(
        &mut client_w,
        &mut client_r,
        &IpcRequest {
            id: "del-b".into(),
            op: "vault.delete_profile".into(),
            payload: json!({
                "workspace_id": u2_id,
                "confirm_delete": true,
                "passphrase": "worker-b-passphrase-456"
            }),
            session_token: None,
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        },
    )
    .await;
    assert!(del.ok);
    assert!(!dir.path().join("workspaces").join(&u2_id).exists());
    assert!(dir.path().join("workspaces").join(&u1_id).exists());

    drop(client_w);
    let _ = server_task.await;
}
