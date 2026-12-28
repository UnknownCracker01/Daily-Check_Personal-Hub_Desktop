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
