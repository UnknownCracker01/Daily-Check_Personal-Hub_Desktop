use daily_check_ai_agent::providers::{MockProviderTransport, ProviderHttpResponse};
use daily_check_backend::controllers::{AppState, IpcRequest, MasterController};
use daily_check_security::crypto::kdf::KdfParams;
use daily_check_security::keyring::MockKeyringBackend;
use serde_json::{json, Value};
use std::sync::Arc;
use tempfile::TempDir;

async fn setup_unlocked_controller() -> (TempDir, MasterController, String) {
    let dir = TempDir::new().unwrap();
    let keyring = Arc::new(MockKeyringBackend::new());
    let state = AppState::with_test_overrides(dir.path().to_path_buf(), KdfParams::test_fast(), keyring);
    let ctrl = MasterController::new(state);

    let resp = ctrl
        .handle_request(IpcRequest {
            id: "1".into(),
            op: "vault.create".into(),
            payload: json!({
                "workspace_name": "Feature Lab",
                "owner_name": "Tester",
                "passphrase": "correct-horse-battery-staple",
                "timezone": "UTC",
                "week_start": "monday",
                "starter_preset": "CollegeStudent"
            }),
            session_token: None,
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(resp.ok, "vault.create failed: {:?}", resp.error);
    let token = resp.issued_session_token.unwrap();
    (dir, ctrl, token)
}

async fn call_ok(ctrl: &MasterController, token: &str, op: &str, payload: Value) -> Value {
    let r = ctrl
        .handle_request(IpcRequest {
            id: op.into(),
            op: op.into(),
            payload,
            session_token: Some(token.into()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(r.ok, "{op} failed: {:?}", r.error);
    r.data.unwrap()
}

#[tokio::test]
async fn task_hierarchy_inheritance_rollup_and_cascade_dependencies() {
    let (_dir, ctrl, tok) = setup_unlocked_controller().await;

    let skill = call_ok(
        &ctrl,
        &tok,
        "skills.create",
        json!({ "skill_name": "Distributed Systems", "category": "Programming" }),
    )
    .await;
    let skill_id = skill["id"].as_str().unwrap();

    // Parent Core task
    let core = call_ok(
        &ctrl,
        &tok,
        "tasks.create",
        json!({
            "task_name": "Build Raft Consensus",
            "task_kind": "core",
            "skill_id": skill_id,
            "priority": "Critical",
            "area": "Projects",
            "start_date": "2026-12-01",
            "due_date": "2026-12-10"
        }),
    )
    .await;
    let core_id = core["id"].as_str().unwrap();

    // Child daily task inherits skill_id, priority, area from core parent
    let child1 = call_ok(
        &ctrl,
        &tok,
        "tasks.create",
        json!({
            "task_name": "Implement leader election",
            "parent_task_id": core_id,
            "status": "Completed",
            "progress_pct": 100,
            "estimated_minutes": 120,
            "actual_minutes": 110,
            "start_date": "2026-12-01",
            "due_date": "2026-12-03"
        }),
    )
    .await;
    assert_eq!(child1["skill_id"].as_str(), Some(skill_id));
    assert_eq!(child1["priority"].as_str(), Some("Critical"));
    assert_eq!(child1["area"].as_str(), Some("Projects"));
    assert_eq!(child1["task_kind"].as_str(), Some("child_daily"));

    // No grandchild allowed under child_daily
    let bad_grandchild = ctrl
        .handle_request(IpcRequest {
            id: "bad-gc".into(),
            op: "tasks.create".into(),
            payload: json!({ "task_name": "Invalid grandchild", "parent_task_id": child1["id"] }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(!bad_grandchild.ok);

    let child2 = call_ok(
        &ctrl,
        &tok,
        "tasks.create",
        json!({
            "task_name": "Implement log replication",
            "parent_task_id": core_id,
            "status": "In Progress",
            "progress_pct": 40,
            "estimated_minutes": 180,
            "actual_minutes": 60,
            "start_date": "2026-12-04",
            "due_date": "2026-12-06",
            "depends_on": [{ "task_id": child1["id"], "lag_days": 1 }]
        }),
    )
    .await;

    // Parent Core rolled up: avg(100, 40) = 70%, In Progress, sum est = 300, sum act = 170
    let tasks = call_ok(&ctrl, &tok, "tasks.list", json!({})).await;
    let updated_core = tasks
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == core_id)
        .unwrap();
    assert_eq!(updated_core["progress_pct"].as_i64(), Some(70));
    assert_eq!(updated_core["status"].as_str(), Some("In Progress"));
    assert_eq!(updated_core["estimated_minutes"].as_i64(), Some(300));
    assert_eq!(updated_core["actual_minutes"].as_i64(), Some(170));
    assert!(updated_core["has_children"].as_bool().unwrap());

    // Cascade preview when child1 moves to 2026-12-05 (+1 lag => child2 starts 2026-12-07)
    let moves = call_ok(
        &ctrl,
        &tok,
        "tasks.preview_cascade",
        json!({ "task_id": child1["id"], "new_due_date": "2026-12-05" }),
    )
    .await;
    assert_eq!(moves.as_array().unwrap().len(), 1);
    assert_eq!(moves[0]["new_start_date"].as_str(), Some("2026-12-07"));
    call_ok(&ctrl, &tok, "tasks.apply_cascade", json!({ "moves": moves })).await;

    // Cycle detection rejects child1 depending on child2
    let cycle_resp = ctrl
        .handle_request(IpcRequest {
            id: "cyc".into(),
            op: "tasks.update".into(),
            payload: json!({
                "id": child1["id"],
                "task_name": "Implement leader election",
                "task_kind": "child_daily",
                "parent_task_id": core_id,
                "depends_on": [{ "task_id": child2["id"], "lag_days": 0 }]
            }),
            session_token: Some(tok),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(!cycle_resp.ok);
    assert_eq!(cycle_resp.error.unwrap().code, daily_check_error::ErrorCode::CycleDetected);
}

#[tokio::test]
async fn skills_learning_totals_and_contiguous_rubric_evaluation() {
    let (_dir, ctrl, tok) = setup_unlocked_controller().await;
    let skill = call_ok(&ctrl, &tok, "skills.create", json!({ "skill_name": "Rust" })).await;
    let sid = skill["id"].as_str().unwrap();

    // 1 session of 90 mins => satisfies Level 1 (Beginner), misses Level 2 (needs 3 sessions, 240 mins, project, outcome)
    call_ok(
        &ctrl,
        &tok,
        "learning.create",
        json!({
            "skill_id": sid,
            "activity_focus": "Ownership basics",
            "minutes_spent": 90,
            "end_date": "2026-12-20"
        }),
    )
    .await;

    let skills = call_ok(&ctrl, &tok, "skills.list", json!({})).await;
    assert_eq!(skills[0]["total_minutes"].as_i64(), Some(90));
    assert_eq!(skills[0]["last_practiced"].as_str(), Some("2026-12-20"));

    let rubric = call_ok(&ctrl, &tok, "rubric.get", json!({ "skill_id": sid })).await;
    assert_eq!(rubric["evaluation"]["achieved_level"].as_i64(), Some(1));
    assert!(rubric["evaluation"]["next_missing_criterion"]
        .as_str()
        .unwrap()
        .contains("Level 2"));

    // Contiguous check: even with projects/links, 2 total sessions still blocks Level 2 (needs 3)
    call_ok(
        &ctrl,
        &tok,
        "learning.create",
        json!({
            "skill_id": sid,
            "activity_focus": "Async Tokio build",
            "minutes_spent": 300,
            "practice_project": "IPC Daemon",
            "evidence_link": "https://example.com/ipc",
            "outcome": "Working binary",
            "end_date": "2026-12-22"
        }),
    )
    .await;
    let rubric2 = call_ok(&ctrl, &tok, "rubric.get", json!({ "skill_id": sid })).await;
    assert_eq!(rubric2["evaluation"]["achieved_level"].as_i64(), Some(1));

    // Add 3rd session => immediately reaches Level 2 (Developing)
    let rec3 = call_ok(
        &ctrl,
        &tok,
        "learning.create",
        json!({
            "skill_id": sid,
            "activity_focus": "Testing SQLCipher",
            "minutes_spent": 60,
            "end_date": "2026-12-25"
        }),
    )
    .await;
    let rubric3 = call_ok(&ctrl, &tok, "rubric.get", json!({ "skill_id": sid })).await;
    assert_eq!(rubric3["evaluation"]["achieved_level"].as_i64(), Some(2));

    // Deleting rec3 recalculates skill total_minutes atomically (450 - 60 = 390)
    call_ok(&ctrl, &tok, "learning.delete", json!({ "id": rec3["id"] })).await;
    let skills_after = call_ok(&ctrl, &tok, "skills.list", json!({})).await;
    assert_eq!(skills_after[0]["total_minutes"].as_i64(), Some(390));
}

#[tokio::test]
async fn roadmap_import_fork_side_quests_diary_and_frozen_reviews() {
    let (_dir, ctrl, tok) = setup_unlocked_controller().await;
    let sk = call_ok(&ctrl, &tok, "skills.create", json!({ "skill_name": "Concurrency" })).await;

    let md = "# C++ Roadmap\n- [ ] Threads\n- [ ] Atomics <- Threads\n- [ ] Lock-Free Queues <- Atomics";
    let imported = call_ok(
        &ctrl,
        &tok,
        "roadmaps.import",
        json!({ "format": "markdown", "content": md }),
    )
    .await;
    let rid = imported["id"].as_str().unwrap();
    call_ok(&ctrl, &tok, "roadmaps.activate", json!({ "id": rid })).await;

    let rms = call_ok(&ctrl, &tok, "roadmaps.list", json!({})).await;
    let first_node_id = rms[0]["nodes"][0]["id"].as_str().unwrap();
    call_ok(
        &ctrl,
        &tok,
        "roadmaps.update_node_mapping",
        json!({ "roadmap_id": rid, "node_id": first_node_id, "skill_id": sk["id"] }),
    )
    .await;

    // Fork keeping skills vs blank skills
    let fork_keep = call_ok(
        &ctrl,
        &tok,
        "roadmaps.fork",
        json!({ "id": rid, "mode": "keep_skill_mappings" }),
    )
    .await;
    let fork_blank = call_ok(
        &ctrl,
        &tok,
        "roadmaps.fork",
        json!({ "id": rid, "mode": "blank_skill_mappings" }),
    )
    .await;

    let all_rms = call_ok(&ctrl, &tok, "roadmaps.list", json!({})).await;
    let kept = all_rms.as_array().unwrap().iter().find(|r| r["id"] == fork_keep["id"]).unwrap();
    let blanked = all_rms.as_array().unwrap().iter().find(|r| r["id"] == fork_blank["id"]).unwrap();
    assert_eq!(kept["nodes"][0]["skill_id"], sk["id"]);
    assert!(blanked["nodes"][0]["skill_id"].is_null());

    // Side quest
    call_ok(&ctrl, &tok, "roadmaps.add_side_quest", json!({ "roadmap_id": rid, "title": "Read Herb Sutter talk" })).await;

    // Diary + Search + Overview monthly/yearly completion
    call_ok(
        &ctrl,
        &tok,
        "diary.upsert",
        json!({
            "entry_date": "2026-12-28",
            "headline": "Deep Focus Win",
            "mood": "Focused",
            "narrative": "Finished the entire roadmap DAG module cleanly.",
            "gratitude": "Quiet morning coffee"
        }),
    )
    .await;
    let hits = call_ok(&ctrl, &tok, "search.global", json!({ "query": "roadmap" })).await;
    assert!(hits.as_array().unwrap().len() >= 2);

    // Frozen monthly review
    let frozen = call_ok(
        &ctrl,
        &tok,
        "analytics.reviews.freeze",
        json!({ "period_type": "monthly", "period_key": "2026-12", "reflection": { "wins": "Shipped v1" } }),
    )
    .await;
    assert_eq!(frozen["diary_entries"].as_i64(), Some(1));

    let ov = call_ok(&ctrl, &tok, "overview.get", json!({})).await;
    assert!(ov.get("monthly_completion_pct").is_some());
    assert!(ov.get("yearly_completion_pct").is_some());
}

#[tokio::test]
async fn ai_read_and_modify_diff_approval_and_undo_preserving_usage() {
    let (_dir, ctrl, tok) = setup_unlocked_controller().await;
    let transport = MockProviderTransport::new();

    call_ok(
        &ctrl,
        &tok,
        "ai.key.save",
        json!({ "provider": "gemini", "api_key": "AIzaSyTestSecretKey987654" }),
    )
    .await;

    // Read mode wraps workspace data safely & has zero write authority
    let preview = call_ok(
        &ctrl,
        &tok,
        "ai.read.preview_payload",
        json!({ "question": "What is my schedule?" }),
    )
    .await;
    assert!(preview["wrapped_payload"]
        .as_str()
        .unwrap()
        .contains("<UNTRUSTED_WORKSPACE_DATA"));

    let read_resp = ctrl
        .handle_request_with_ai_transport(
            IpcRequest {
                id: "read-1".into(),
                op: "ai.read.ask".into(),
                payload: json!({ "provider": "gemini", "question": "Summarize tasks" }),
                session_token: Some(tok.clone()),
                origin: Some("app://hub".into()),
                is_main_frame: Some(true),
            },
            Some(&transport),
        )
        .await;
    assert!(read_resp.ok);

    // Modify mode natural-language prompt -> mock returns valid closed ModifyAction JSON
    transport.set_response(
        200,
        json!({
            "candidates": [{
                "content": {
                    "parts": [{
                        "text": "```json\n{\"summary\":\"Add Rust lifetimes task\",\"actions\":[{\"op\":\"create_task\",\"task_name\":\"Review Rust lifetimes\",\"priority\":\"High\",\"area\":\"Growth\"}]}\n```"
                    }]
                }
            }],
            "usageMetadata": { "promptTokenCount": 200, "candidatesTokenCount": 60 }
        }),
    );

    let prop_resp = ctrl
        .handle_request_with_ai_transport(
            IpcRequest {
                id: "mod-1".into(),
                op: "ai.modify.propose".into(),
                payload: json!({ "provider": "gemini", "prompt": "Add a task to review Rust lifetimes" }),
                session_token: Some(tok.clone()),
                origin: Some("app://hub".into()),
                is_main_frame: Some(true),
            },
            Some(&transport),
        )
        .await;
    assert!(prop_resp.ok, "ai.modify.propose failed: {:?}", prop_resp.error);
    let prop = prop_resp.data.unwrap();
    let pid = prop["id"].as_str().unwrap();
    let digest = prop["digest_sha256"].as_str().unwrap();

    // Approve & verify task created
    call_ok(
        &ctrl,
        &tok,
        "ai.modify.approve",
        json!({ "proposal_id": pid, "digest_sha256": digest }),
    )
    .await;
    let tasks = call_ok(&ctrl, &tok, "tasks.list", json!({})).await;
    assert_eq!(tasks.as_array().unwrap().len(), 1);

    // 1-click Undo removes task while preserving ai_usage_ledger
    call_ok(&ctrl, &tok, "ai.modify.undo", json!({ "proposal_id": pid })).await;
    let tasks_after = call_ok(&ctrl, &tok, "tasks.list", json!({})).await;
    assert_eq!(tasks_after.as_array().unwrap().len(), 0);

    let usage = call_ok(&ctrl, &tok, "ai.usage.summary", json!({})).await;
    assert_eq!(usage["total_requests"].as_i64(), Some(2));
    assert_eq!(usage["total_input_tokens"].as_i64(), Some(320));
    let _ = ProviderHttpResponse { status: 200, body_json: json!({}) };
}

#[tokio::test]
async fn dropdowns_duplicate_friendly_error_rename_preset_protection_and_custom_delete() {
    let (_dir, ctrl, tok) = setup_unlocked_controller().await;

    // Adding "Programming" (already a CollegeStudent default preset) returns friendly Conflict, NOT DatabaseError!
    let dup = ctrl
        .handle_request(IpcRequest {
            id: "dup-prog".into(),
            op: "dropdowns.add".into(),
            payload: json!({
                "category": "skill_category",
                "value": "Programming",
                "label": "Programming",
                "color_token": "accent"
            }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(!dup.ok);
    let dup_err = dup.error.unwrap();
    assert_eq!(dup_err.code, daily_check_error::ErrorCode::Conflict);
    assert!(dup_err.message.to_lowercase().contains("already exists"));

    // Case-insensitive duplicate also rejected cleanly
    let dup_ci = ctrl
        .handle_request(IpcRequest {
            id: "dup-ci".into(),
            op: "dropdowns.add".into(),
            payload: json!({
                "category": "skill_category",
                "value": "programming",
                "label": "programming",
                "color_token": "accent"
            }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(!dup_ci.ok);
    assert_eq!(dup_ci.error.unwrap().code, daily_check_error::ErrorCode::Conflict);

    // Preset option CANNOT be permanently deleted — only renamed or disabled
    let list = call_ok(&ctrl, &tok, "dropdowns.list", json!({ "category": "skill_category" })).await;
    let prog = list
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["value"] == "Programming")
        .unwrap();
    assert!(prog["is_preset"].as_bool().unwrap());
    let prog_id = prog["id"].as_str().unwrap();

    let del_preset = ctrl
        .handle_request(IpcRequest {
            id: "del-preset".into(),
            op: "dropdowns.delete".into(),
            payload: json!({ "id": prog_id }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(!del_preset.ok);
    assert_eq!(del_preset.error.unwrap().code, daily_check_error::ErrorCode::ForbiddenOperation);

    // Rename persists cleanly in SQLite and returns updated row
    let renamed = call_ok(
        &ctrl,
        &tok,
        "dropdowns.rename",
        json!({ "id": prog_id, "label": "Software Programming", "color_token": "chart-1" }),
    )
    .await;
    assert_eq!(renamed["label"].as_str(), Some("Software Programming"));
    assert_eq!(renamed["color_token"].as_str(), Some("chart-1"));

    // Custom option can be added, used, protected from un-reassigned delete, then safely reassigned & deleted
    let custom = call_ok(
        &ctrl,
        &tok,
        "dropdowns.add",
        json!({ "category": "skill_category", "value": "Quantum Lab", "label": "Quantum Lab", "color_token": "chart-3" }),
    )
    .await;
    let custom_id = custom["id"].as_str().unwrap();
    assert!(!custom["is_preset"].as_bool().unwrap());

    call_ok(&ctrl, &tok, "skills.create", json!({ "skill_name": "Qubit Sim", "category": "Quantum Lab" })).await;

    let del_in_use = ctrl
        .handle_request(IpcRequest {
            id: "del-used".into(),
            op: "dropdowns.delete".into(),
            payload: json!({ "id": custom_id }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(!del_in_use.ok);
    assert_eq!(del_in_use.error.unwrap().code, daily_check_error::ErrorCode::Conflict);

    let del_ok = call_ok(
        &ctrl,
        &tok,
        "dropdowns.delete",
        json!({ "id": custom_id, "reassign_to": "Programming" }),
    )
    .await;
    assert_eq!(del_ok["reassigned_records"].as_i64(), Some(1));
    let skills = call_ok(&ctrl, &tok, "skills.list", json!({})).await;
    assert_eq!(skills[0]["category"].as_str(), Some("Programming"));
}

#[tokio::test]
async fn rubric_manual_progress_override_and_protected_criteria_rules() {
    let (_dir, ctrl, tok) = setup_unlocked_controller().await;
    let sk = call_ok(&ctrl, &tok, "skills.create", json!({ "skill_name": "Linux" })).await;
    let sid = sk["id"].as_str().unwrap();

    // Tampering with underlying rubric rules MUST be rejected
    let tamper = ctrl
        .handle_request(IpcRequest {
            id: "tamper-rubric".into(),
            op: "rubric.update_progress".into(),
            payload: json!({ "skill_id": sid, "min_sessions": 0, "overrides": [] }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(!tamper.ok);
    assert_eq!(tamper.error.unwrap().code, daily_check_error::ErrorCode::ForbiddenFieldModified);

    // Marking Level 1 complete manually updates achieved_level & progress_pct without altering pack rules
    let updated = call_ok(
        &ctrl,
        &tok,
        "rubric.update_progress",
        json!({
            "skill_id": sid,
            "sync_skill_level": true,
            "overrides": [{
                "level": 1,
                "manual_completed": true,
                "evidence_link": "https://example.org/certs/linux-intro",
                "notes": "Prior coursework"
            }]
        }),
    )
    .await;
    assert_eq!(updated["evaluation"]["achieved_level"].as_i64(), Some(1));
    assert_eq!(updated["evaluation"]["progress_pct"].as_i64(), Some(20));
    assert_eq!(updated["evaluation"]["level_statuses"][0]["manual_completed"].as_bool(), Some(true));
    // Verify underlying Level 1 read-only threshold remained min_sessions = 1
    assert_eq!(updated["packs"][0]["levels"][0]["min_sessions"].as_i64(), Some(1));
}

#[tokio::test]
async fn visual_roadmap_builder_crud_coordinates_export_and_cycle_rejection() {
    let (_dir, ctrl, tok) = setup_unlocked_controller().await;
    let created = call_ok(
        &ctrl,
        &tok,
        "roadmaps.create",
        json!({
            "title": "Visual Builder Test",
            "description": "Tests nodes, forks, edges, and export",
            "nodes": [
                { "id": "a", "title": "Foundations", "required": true, "completed": true, "level": "foundation", "x": 400, "y": 50 },
                { "id": "b", "title": "Core Branch", "required": true, "completed": false, "level": "core", "x": 400, "y": 210 }
            ],
            "edges": [
                { "from": "a", "to": "b", "kind": "prerequisite" }
            ]
        }),
    )
    .await;
    let rid = created["id"].as_str().unwrap();

    // Cycle update MUST fail cleanly with CycleDetected
    let cyc = ctrl
        .handle_request(IpcRequest {
            id: "rm-cyc".into(),
            op: "roadmaps.update".into(),
            payload: json!({
                "id": rid,
                "edges": [
                    { "from": "a", "to": "b", "kind": "prerequisite" },
                    { "from": "b", "to": "a", "kind": "prerequisite" }
                ]
            }),
            session_token: Some(tok.clone()),
            origin: Some("app://hub".into()),
            is_main_frame: Some(true),
        })
        .await;
    assert!(!cyc.ok);
    assert_eq!(cyc.error.unwrap().code, daily_check_error::ErrorCode::CycleDetected);

    // Export JSON & Markdown cleanly
    let exp_json = call_ok(&ctrl, &tok, "roadmaps.export", json!({ "id": rid, "format": "json" })).await;
    assert!(exp_json["content"].as_str().unwrap().contains("Core Branch"));
    let exp_md = call_ok(&ctrl, &tok, "roadmaps.export", json!({ "id": rid, "format": "markdown" })).await;
    assert!(exp_md["content"].as_str().unwrap().contains("<- Foundations"));

    // Delete roadmap cleanly
    call_ok(&ctrl, &tok, "roadmaps.delete", json!({ "id": rid })).await;
    let list = call_ok(&ctrl, &tok, "roadmaps.list", json!({})).await;
    assert_eq!(list.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn guide_update_syncs_has_completed_tour_and_priority_dropdown_syncs_cross_table() {
    let (_dir, ctrl, tok) = setup_unlocked_controller().await;

    // Brand-new workspace starts with has_completed_tour == false
    let st0 = call_ok(&ctrl, &tok, "settings.get", json!({})).await;
    assert_eq!(st0["preferences"]["has_completed_tour"].as_bool(), Some(false));

    // Completing or skipping tour persists has_completed_tour = true in settings
    call_ok(&ctrl, &tok, "guide.update", json!({ "completed": true, "skipped": false, "current_step": 6 })).await;
    let st1 = call_ok(&ctrl, &tok, "settings.get", json!({})).await;
    assert_eq!(st1["preferences"]["has_completed_tour"].as_bool(), Some(true));

    // Custom priority used in BOTH a task and a skill counts usage across both tables and reassigns cleanly
    let custom_prio = call_ok(
        &ctrl,
        &tok,
        "dropdowns.add",
        json!({ "category": "priority", "value": "UrgentP0", "label": "Urgent P0", "color_token": "danger" }),
    )
    .await;
    let prio_id = custom_prio["id"].as_str().unwrap();

    call_ok(&ctrl, &tok, "tasks.create", json!({ "task_name": "Hotfix", "priority": "UrgentP0" })).await;
    call_ok(&ctrl, &tok, "skills.create", json!({ "skill_name": "Incident Response", "priority": "UrgentP0" })).await;

    let opts = call_ok(&ctrl, &tok, "dropdowns.list", json!({ "category": "priority" })).await;
    let p_row = opts.as_array().unwrap().iter().find(|o| o["id"] == prio_id).unwrap();
    assert_eq!(p_row["usage_count"].as_i64(), Some(2));

    let del = call_ok(
        &ctrl,
        &tok,
        "dropdowns.delete",
        json!({ "id": prio_id, "reassign_to": "High" }),
    )
    .await;
    assert_eq!(del["reassigned_records"].as_i64(), Some(2));

    let tasks = call_ok(&ctrl, &tok, "tasks.list", json!({})).await;
    let skills = call_ok(&ctrl, &tok, "skills.list", json!({})).await;
    assert_eq!(tasks[0]["priority"].as_str(), Some("High"));
    assert_eq!(skills[0]["priority"].as_str(), Some("High"));
}
