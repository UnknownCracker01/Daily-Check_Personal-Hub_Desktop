# Daily Check — Personal Hub (Desktop Edition) Engineering Log

Append-only dated log of engineering decisions, architecture notes, phase completions, and verification results.

---

## 2026-12-28 — Phase 0: Repository Initialization, Governance & Workspace Skeleton
- **Scope**: Initialized single-tree Git repository on `main` inside `Desktop/` with remote `https://github.com/UnknownCracker01/Daily-Check_Personal-Hub_Desktop.git` (no `v1/`/`v2/`/`v3/` folders; no Mobile/WorkSpace Hub files).
- **Toolchain Facts Verified**:
  - Rust: `rustc 1.101.0` / `cargo 1.101.0` at `/home/MrAOS/.cargo/bin`.
  - Space-safe target dir: `CARGO_TARGET_DIR=/tmp/daily-check-desktop-target` (avoids spaces in `OUT_DIR` during SQLCipher C compilation).
  - Linux keyring: configured with pure-Rust `async-secret-service` + `async-io` + `crypto-rust` (`libdbus-1-dev` absent on host).
  - `jsonschema`: `default-features = false` for 100% offline Draft 2020-12 validation.
  - `rand`: pinned to `0.8.8` to match `rand_core 0.6` across crypto crates.
  - Electron: `v33.4.11` binary already cached locally.
- **Created**: Exact directory hierarchy from Section 2, `.gitignore`, `LICENSE`, `README.md`, `WRAP_MANIFEST.md`, `Docs/AI/AGENT_RULES.md` (all 14 rules), `Docs/AI/ARCHITECTURE_MAP.md`, `Docs/AI/IPC_CATALOG.md`, root `Cargo.toml`, root `package.json`, and initial crate manifests/stubs.
- **Status**: Ready to commit Phase 0 and begin Phase 1.

## 2026-12-28 — Phases 1, 2 & 3: Full Rust Workspace (Security, Database, Setter, MVC Backend, Domain Engines, Plugins & BYOK AIAgent)
- **Phase 1 Built**:
  - `ErrorHandling/`: Typed `ErrorCode` enum, plain-English `UserErrorPayload` with remediation & field hints, and `redact_diagnostic_text` / `build_redacted_diagnostic_bundle`.
  - `Security/`: Argon2id (64 MiB default + test-fast mode), XChaCha20-Poly1305 dual-slot `VaultHeader`, Base32 checksum recovery key, authenticated chunked backup envelope (pre-KDF manifest check), `0700`/`0600` + symlink refusal, strict depth-32/no-duplicate-key JSON parser, Draft 2020-12 offline validator, NFC/safe-Markdown/URL/path validators, constant-time 256-bit RAM session manager, closed IPC allowlist, unlock backoff throttle, origin/frame guard, RAII `WriteFreezeCoordinator`, and isolated-thread timeout `OsKeyringBackend` + `MockKeyringBackend`.
  - `Setter/`: `CURRENT_SCHEMA_VERSION = 3` Draft 2020-12 schema, `inspect_backup_json` column diff detector (`v1`, `v2`, `v3`, `v4+`), and deterministic `migrate_backup_json` (renaming legacy `daily_logs` -> `diary_entries`, converting hours -> minutes, preserving optional dropped-field notes).
  - `Database/`: SQLCipher AES-256 opener (`PRAGMA cipher_version` fail-closed, WAL, FULL sync, `foreign_keys = ON`, `cipher_memory_security = ON`), all 17 tables, JSON-driven seeders, deterministic `UndoManager` (preserving `ai_usage_ledger`), and transactional `BackupManager` engaging `WriteFreezeLease`.
- **Phase 2 Built**:
  - Externalized `Dropdowns/{OfficeWorker,SchoolStudent,CollegeStudent}/preset.json`, `Settings/{defaults,preferences.schema,write_freeze_policy}.json`, and disabled-by-default `Custom/{policy.json,user-overrides.template.css,README.md}`.
  - `Roadmap/` (DAG cycle detection with chain, topological layers, required-closure warnings, Next Unblocked queue, safe Markdown & JSON import, fork keep/blank skills, side quests).
  - `Rubric/` (5-level offline pack & contiguous evidence evaluator).
  - `Analytics/` (exact-integer basis points/minutes metrics, 10d/14d trends, diary streak, frozen periodic reviews).
  - `Plugins/` (Ed25519 raw-byte signature verification before JSON parsing, SHA-256 WASM pin, closed permission grants, isolated `daily-check-plugin-worker` binary with `env_clear()`, zero WASI/host imports, 32 MiB memory cap, fuel cap, 256 KiB IO cap, 2s wall-clock kill).
  - `Backend/` (strict MVC `Models/`, `Views/`, `Controllers/` + framed 4-byte BE stdin/stdout `daily-check-backend` binary).
- **Phase 3 Built**:
  - `AIAgent/`: `Providers/` (HTTPS-only no-redirect allowlisted adapters for Gemini, OpenAI, Anthropic + `MockProviderTransport`), `Permissions/` (forbidden-field blocklist, `<UNTRUSTED_WORKSPACE_DATA>` delimiter wrapper, prompt-injection scanner, SHA-256 digest, 10-min TTL, `expected_rev`), `ReadMode/` (read-only `&Connection` context assembler), `ModifyMode/` (14 closed typed CRUD actions, Before/After Diff Cards, digest-verified approve, 1-click Undo), and `UsageTracker/` (persistent `ai_usage_ledger`).
- **Build adjustments**: Disabled default `wasmtime` debuginfo features (`default-features = false, features = ["runtime", "cranelift", "std"]`) so the entire 10-crate workspace resolves and compiles 100% offline.
- **Status**: Verified compiling cleanly; committing Phases 1–3 before building Frontend (Phase 4) and Wrap (Phase 5).

## 2026-12-28 — Phases 4, 5 & 6: Frontend Fluent 2 UI, Hardened Electron Wrap, Docs & Complete Verification
- **Phase 4 Built (`Frontend/`)**:
  - `UI_Design/WebsiteBase/`: pure local CSS3 design tokens, 5 distinct WCAG AA/AAA Fluent 2 themes (`Fluent Warm Light`, `Fluent Warm Dark`, `Fluent Cool Paper`, `Soft Lavender`, `High Contrast Ink`) with distinct surfaces, accents, shadows & `--chart-1..5`, plus responsive reflow down to `820×620`. Scaffolded `ApplicationBase/` & `GameBase/` placeholders.
  - Bundled 7 local theme-aware SVGs in `Frontend/public/assets/svg/` + 6 zero-edit `<OfflineImageSlot />` raster image slots documented in `Frontend/public/assets/images/README.md`.
  - Built all 15 `CoreFeatures/` modules: `SharedUI` (`VaultGate`, `Primitives`, `App` shell, collapsible grouped sidebar, breadcrumbs, global `Ctrl/Cmd+K` search, Write-Freeze banner, Ask-First backup modal), `Overview` (clickable KPIs, monthly/yearly bars, zero duplicated Add Task form), `TaskManager` (single owner, List/Cards/Gantt + cascade move preview), `Skills`, `Rubric` (5-level contiguous evaluator), `LearningHistory`, `Diary` (upgraded reflective journal + timeline), `Planners` (Weekly priorities/pins/overload + Monthly goals/focus skills/calendar), `Roadmap` (layered DAG, MD/JSON import, fork, side quests), `Analytics` (Recharts + frozen monthly/yearly reviews), `AIAgent` (OS Keychain masked BYOK keys, Read Mode payload preview, Modify Mode diff/SHA-256/1-click Undo, Usage Tracker), `Dropdowns` (contextual drawer preserving unsaved form state), `Settings` (5-theme gallery, preferences, Setter migrator, health, diagnostics, disabled `Custom/` status), `Plugins` (Ed25519 + Wasmtime UI), and `Guide` (dynamic tour + static tips).
  - Unified entire npm workspace on `react@18.3.1` / `react-dom@18.3.1` via root `overrides` so `Frontend`, `lucide-react`, `recharts`, and `@testing-library/react` share one React instance.
- **Phase 5 Built (`Wrap/`, `scripts/`, `Docs/{User,Dev}/`)**:
  - Hardened Electron wrapper (`sandbox`, `contextIsolation`, `nodeIntegration: false`, `webviewTag: false`, `webSecurity: true`), custom `app://hub` protocol with path-traversal/symlink refusal & strict `connect-src 'none'` CSP, framed anonymous stdin/stdout `FramedIpcBridge` holding RAM-only session token stripped from renderer responses & zeroed on lock, `AutoLockManager` (15-min idle + suspend/lock-screen + `Ctrl/Cmd+Shift+L`), Ask-First `AutoBackupScheduler`, A/B `recoverySlots`, `fuses.config.cjs`, and `electron-builder.yml` matching `WRAP_MANIFEST.md`.
  - Helper scripts: `scripts/build-rust.mjs`, `scripts/test-rust.mjs`, `scripts/verify-hygiene.mjs`.
  - User & Dev docs: `Docs/User/{USER_GUIDE,BACKUP_AND_RECOVERY,AI_SETUP_GUIDE}.md`, `Docs/Dev/{DEVELOPER_SETUP,MVC_CONTRIBUTION_GUIDE,EXTENDING_THEMES_AND_PLUGINS}.md`.
- **Phase 6 Fixes & Verification**:
  - Switched Cargo target directory from 7.5G `/tmp` tmpfs to workspace `target/` (839 GB free; ignored by `.gitignore`) so SQLCipher + Wasmtime build cleanly even in space-containing paths.
  - Fixed Wasmtime plugin worker security config by adding `config.wasm_relaxed_simd(false)` alongside `config.wasm_simd(false)`.
  - Fixed `Testing/Security/security_test.rs` `wasm-encoder 0.219.2` API (`types.ty().function`).
  - Added Backend hierarchy guard (`parent_kind == "core"`, disallow demoting parent with active children), `DAILY_CHECK_PLUGIN_WORKER_BIN` lookup, and natural-language BYOK `ai.modify.propose`.
  - Verified ALL gates exit `0`:
    - `npm run build:rust` (release binaries copied to `Wrap/bin/`)
    - `npm run typecheck` (`Frontend` & `Wrap` strict TypeScript)
    - `npm run build` (Vite `sourcemap: false` + Wrap `tsc`)
    - `npm run test:ui` (Vitest: **4/4 files, 13/13 tests passed**)
    - `npm run test:rust` (Cargo: **14/14 integration tests passed** across `Compatibility` [3], `Features` [4], `Integration` [1], `Security` [6])
    - `npm run verify:hygiene` (**PASSED**)
- **Stop Point Respected**: Stopped cleanly BEFORE `git push`, GitHub Actions workflow activation, or GitHub Release publishing.

## 2026-12-28 — Startup Origin Handshake Fix & `npm start` Scripts
- **Root Cause**: In `Wrap/src/main.ts`, `ipcMain.handle('hub:ipc-invoke', ...)` extracted the renderer frame origin with `new URL(senderFrame?.url ?? '').origin`. Because `app:` is a custom non-special scheme in Node's WHATWG `URL` parser, `new URL('app://hub/index.html').origin` evaluates to `'null'` instead of `'app://hub'`. `FramedIpcBridge.invoke()` rejected every IPC request (including the initial `vault.status` handshake) with `INVALID_ORIGIN`, leaving the renderer stuck on `"Starting encrypted workspace engine…"`.
- **Fixes Applied**:
  - Added `extractOrigin()` in `Wrap/src/ipcBridge.ts` to derive canonical `scheme://host` origins for custom schemes (rejecting userinfo/empty/malformed URLs) and tightened `FramedIpcBridge.invoke()` to reject `meta.origin !== undefined && meta.origin !== TRUSTED_APP_ORIGIN` (blocking empty origins too).
  - Updated `Wrap/src/main.ts` to use `extractOrigin(senderFrame?.url ?? '')` and pass the workspace `Desktop/` root as `cwd` to `FramedIpcBridge` when present so `daily-check-backend` resolves externalized `Custom/`/`Dropdowns/`/`Settings/` cleanly regardless of launch directory.
  - Added `"start": "electron ."` to `Wrap/package.json` and `"start": "npm --workspace Wrap run start"` to root `package.json`.
  - Added `extractOrigin` and empty-origin regression assertions in `Testing/Security/wrap_security.test.ts`.
- **Verification**: Rebuilt `Wrap` (`npm run build:wrap`), ran `npm --workspace Wrap run typecheck`, `npm run test:ui` (4/4 files, 13/13 tests passed), `npm run verify:hygiene` (PASSED), and verified live Electron startup loads `app://hub/index.html`, succeeds on `vault.status` (`ok: true`), and renders `VaultGate`.

## 2026-12-28 — Legacy v2 Backup Conversion to Desktop v3 Schema
- **Output**: Saved converted backup strictly to `Docs/Dev/personal-hub-backup-desktop-v3.json` (79,004 bytes). Original v2 upload left untouched.
- **Record Counts**: `settings` (8), `dropdown_options` (124), `skills` (8, `SKL-001`–`SKL-008`), `tasks` (21), `learning_history` (8, `LOG-001`–`LOG-008`), `diary_entries` (11 from `daily_logs`), `calendar_events` (19), `weekly_plans` (2 from `weekly_planner`), and empty `monthly_plans`, `roadmaps`, `rubric_evaluations`, `periodic_reviews`.
- **Key Renames & Conversions** (also recorded in `_migration_notes` inside the JSON):
  - Root: `schemaVersion` -> `schema_version` (`3`), `exportedAt` -> `exported_at`, added `app_version: "1.0.0"`.
  - `settings`: array -> object; normalized `weekStart` (`"1"` -> `"monday"`), `workingHoursPerDay` (`"16"` -> `16`), `defaultCalendarView` (`"month"` -> `"monthly"`), `defaultTaskView` (`"card"` -> `"cards"`).
  - `dropdown_options`: `color` -> `color_token` (`"info"` -> `"accent"`, `"neutral"` -> `"muted"`, `""` -> `"accent"`), `is_disabled` -> `is_active` (inverted), added `is_preset: 0`; dropped legacy `is_default`, `created_at`, `updated_at`.
  - `skills`: `total_hours` -> `total_minutes` (×60), `progress` -> `progress_pct`, `sub_skills` -> `sub_skills_json`, string `current_level`/`target_level` -> integer `0..5`, `confidence` (`"Moderate"`) -> `3`.
  - `tasks`: `estimated_hours`/`actual_hours` -> `estimated_minutes`/`actual_minutes` (×60), `progress` -> `progress_pct`, `depends_on` -> `depends_on_json`, `dependency_status` normalized (`ready`/`blocked`), empty `skill_id`/`start_date`/`due_date` -> `null` (FK-safe); preserved `completed_date` inside `notes` where present.
  - `learning_history`: `hours_spent` -> `minutes_spent` (×60), empty `task_id` -> `null` (FK-safe).
  - `daily_logs` -> `diary_entries`: `date` -> `entry_date`, `focus` -> `headline`, `summary` + `reflections` -> `narrative`, `events` -> `events_text`, `learned` -> `key_takeaways`, `tomorrow` -> `tomorrow_letter`; defaulted `mood: "Calm"`, `daily_intention: ""`, `gratitude: ""`, IDs `DRY-YYYY-MM-DD`.
  - `calendar_events`: `date` -> `event_date`, added `start_time`/`end_time`, `updated_at = created_at`; preserved legacy `status`/`priority`/`task_id` metadata inside `notes` (including legacy missing task ref `TSK-008` on event `f2087b99-527f-4d5c-9959-5c9ce568cb5d`).
  - `weekly_planner` -> `weekly_plans`: `week_key` -> ISO Monday `week_start_date` (`2026-W46` -> `2026-11-09`, `2026-W49` -> `2026-11-30`), `weekly_priorities` -> `priorities_json`; preserved `days_json` items in `notes`.
- **Verification**:
  - `daily-check-backend` framed IPC `vault.inspect_backup` (real `Setter/` validator + strict JSON parser): `ok: true`, `direction: "same_version"`, `requires_confirmation: false`, `collection_diffs: []`, `"Backup matches active schema v3. Ready to restore."`.
  - In-memory SQLite validation against exact `Database/migrations.rs` `SCHEMA_V3_SQL` with `PRAGMA foreign_keys = ON`: 193 rows + 8 settings inserted cleanly, `0` FK errors, `integrity_check: ok`, and all `tasks.depends_on_json` references resolved.

## 2026-12-29 — Comprehensive UX, Functional, Storage & Security Upgrade Pass (All 15 Items)
- **A. Auth, Sidebar & Navigation**:
  - `VaultGate.tsx`: Added `Confirm Passphrase` field on Create Workspace (and Recover) with live match validation, `Eye`/`EyeOff` mask toggles, inline `role="alert"` error messages, and disabled submit until matched and ≥12 chars.
  - `layout.css` + `tokens.css` + `App.tsx`: Fixed collapsed sidebar to cleanly collapse to a centered **68px icon-only rail** (`overflow-x: hidden`, text/group labels hidden at all viewports when collapsed, hairline dividers, floating `rail-tooltip` on hover/focus).
  - `Primitives.tsx`: Added reusable `<HeaderFilterBar />` horizontal scrollable sub-tab/filter pill bar and `<ModalDialog />` centered popup modal (overlay scrim, `Esc` close, Tab focus trap, focus restoration, responsive down to `820×620`).
  - Converted Task, Skill, Learning History, Dropdown, Event, Review, Roadmap Node/Meta/Fork/Quest, Backup, Diagnostics, and Plugin dialogs to centered `<ModalDialog />` windows.
- **B. Dropdowns & Complete Default Presets**:
  - Expanded all 3 external presets (`Dropdowns/OfficeWorker/preset.json`, `SchoolStudent/preset.json`, `CollegeStudent/preset.json`) across 13 categories including newly added `skill_status` and `event_category` (ensuring `CollegeStudent` `skill_category` has `"Programming"` cleanly).
  - Added `ensure_missing_preset_options()` in `Database/seeders.rs` to seed missing preset categories on unlock/recover without clobbering existing user edits.
  - Fixed `"local database error occurred"` duplicate `"Programming"` bug via pre-insert case-insensitive conflict check returning friendly `ErrorCode::Conflict` (including disabled-option hint).
  - Replaced `window.prompt()` with inline label + color editing via `dropdowns.rename` returning updated row; added `dropdowns.delete` enforcing **Preset delete refusal (`ForbiddenOperation`)** and custom-only deletion with usage check + safe reassignment. Added dedicated `Dropdowns` screen (`DropdownsScreen`).
- **C. Local Evidence Storage + Paired JSON/ZIP Backups**:
  - Created `Storage/` workspace crate (`Storage/Cargo.toml`, `Storage/lib.rs`, `Storage/zip_archive.rs`) registered in `Cargo.toml`, `WRAP_MANIFEST.md`, `Wrap/electron-builder.yml`, and `scripts/verify-hygiene.mjs`.
  - Added `Security/Validators/evidence.rs` (25 MiB per-file cap, 500 MiB / 2,000-entry archive caps, allowlisted extension + magic-byte checks for `pdf`, `doc`, `docx`, `png`, `jpg`, `jpeg`, `webp`, `txt`, `md`, canonical `storage://<uuid>` validation, Zip-Slip refusal) and `ErrorHandling` codes (`FileTooLarge`, `UnsupportedFileType`, `StorageIntegrityFailed`).
  - Added `evidence_files` table in `Database/migrations.rs` (optional in `Setter/schema_v3.rs` so existing v3 backups remain zero-diff compatible) and full `0700`/`0600` UUID file storage, symlink refusal, SHA-256 tamper verification, preview, and reference-safe deletion.
  - Implemented pure safe-Rust PKZIP v2.0 writer (Store) and hardened reader (Store + RFC 1951 Deflate inflate with zip-bomb budget, UNIX symlink rejection, Zip-Slip guard, CRC-32 verification).
  - Removed all raw JSON/Markdown/hex paste textareas across `VaultGate`, `App` backup modal, `SettingsScreen`, `RoadmapScreen`, and `PluginsScreen`; replaced with native Electron Main OS file dialogs (`Wrap/src/main.ts` + `preload.ts`, keeping opaque file tokens in Main RAM and zero raw `fs` APIs in Renderer) and `<PairedBackupNotice />` reminding users to export/import BOTH Database `.json` AND Storage `.zip` together under `Write-Freeze`.
- **D. Rubric, Full Inline CRUD & Visual `roadmap.sh`-Style Builder**:
  - `Rubric/lib.rs` + `RubricScreen.tsx`: Fixed skill selector dropdown (`useMemo` + synced `initialSkillId` + horizontal skill pills), counted `storage://` local files in evidence links, added manual prior-knowledge level check-offs & interactive progress bar persisted via `rubric.update_progress`, while rejecting any payload attempting to tamper with read-only rubric criteria (`ForbiddenFieldModified`).
  - Full inline CRUD (`Add` / `Edit` / `Delete` with Lucide icons) audited across all views (`skills.delete`, `diary.delete`, `planners.weekly.delete`, `planners.monthly.delete`, `roadmaps.update`, `roadmaps.delete`, `roadmaps.export`, `analytics.reviews.delete`, `plugins.delete`, `dropdowns.delete`).
  - `Roadmap/` + `RoadmapScreen.tsx`: Built interactive `roadmap.sh`-style pan/zoom/fit-to-view DAG canvas with draggable positioned nodes (`x`/`y`), cubic-Bezier SVG edges, Add/Edit/Delete nodes modal (level, required/optional, status, linked skill/task), visual Connect Edge mode with cycle prevention warning, `+ Branch / Fork`, Auto-Layout, Undo/Save, Side Quests CRUD, and native JSON/MD file Import/Export.
- **E. 3-Month Internship Showcase Data**:
  - Created `Docs/Dev/showcase-3month-internship-demo.json` (never hardcoded in app source): 87 dropdown options, 8 skills, 42 tasks (5 Core + 15 Child Daily + 22 Independent Daily), 69 learning history logs (daily coverage Dec 16–29), 45 diary entries (16-day streak), 24 calendar events, 13 weekly plans, 4 monthly plans, 2 visual roadmaps, 3 rubric evaluations, and 3 frozen monthly reviews.
- **Verification**:
  - `npm run test:rust`: **19/19 integration tests passed** (`Compatibility` [4], `Features` [7], `Integration` [1], `Security` [7])
  - `npm run build:rust`: Release binaries compiled and synced to `Wrap/bin/`
  - `npm run typecheck`: `Frontend` & `Wrap` strict TypeScript passed
  - `npm run build`: Vite production build (`sourcemap: false`) + Wrap `tsc` passed
  - `npm run test:ui`: **4/4 files, 17/17 tests passed**
  - `npm run verify:hygiene`: **PASSED**
- **Stop Point**: Committed locally on `main`; NOT pushed and no GitHub Actions run.

## 2026-12-29 — Multi-User Workspace Isolation & 90-Day Inactivity Auto-Delete
- **Per-Workspace Isolation (`Database/registry.rs`, `AIAgent/Providers/mod.rs`, `Backend/Controllers/mod.rs`)**:
  - Isolated every user account under `<device_dir>/workspaces/<workspace_id>/` (`0700`/`0600`) with its own `workspace.db`, `vault.json`, `storage/`, and per-workspace OS Keychain namespace `byok:<workspace_id>:<provider>` (with `purge_workspace_provider_keys` cleanup).
  - Added canonical UUID validation, symlink refusal, and legacy single-workspace auto-migration (`workspace.vault.json` -> `workspaces/<id>/vault.json`).
  - Locking or switching profiles clears `db`, `master_key`, `active_workspace_id`, and zeroizes the 256-bit RAM session token (Backend + Electron Main `FramedIpcBridge`).
- **90-Day Inactivity Auto-Delete (`Database/registry.rs`, `Settings/`, `SettingsScreen.tsx`)**:
  - Added secret-free device metadata index `workspaces/registry.json` (`0600`) storing only `workspace_id`, `display_name`, `preset`, `last_unlocked_ms`, `inactivity_delete_days` (default `90`), `auto_delete_enabled` (default `true`), and one-time `removal_notices`.
  - Startup cleanup permanently removes expired inactive profiles (`>= inactivity_delete_days`), purges their OS Keychain secrets, records a plain-English removal notice shown once on the Login screen, and leaves active profiles untouched. Profiles with `<= 14 days` remaining display an amber countdown badge.
  - Added `auto_delete_enabled` and `inactivity_delete_days` (`1..=3650`) to `Settings/defaults.json`, `Settings/preferences.schema.json`, and `SettingsScreen.tsx` (synced back to `workspaces/registry.json` on update).
- **Multi-User `VaultGate` & Closed IPC Allowlists**:
  - Added `vault.delete_profile`, `vault.dismiss_notices`, and `vault.create_and_restore` across `Security/Middleware/allowlist.rs`, `Wrap/src/ipcBridge.ts`, and `Docs/AI/IPC_CATALOG.md`, plus native paired `.json`/`.zip` file token handlers in `Wrap/src/main.ts` & `preload.ts`.
  - Redesigned `VaultGate.tsx` into **Profiles / Sign In** (with preset badges, amber countdown warnings, one-time cleanup banner, inline **Recover with Key**, and explicit **Delete Account** modal), **Sign Up** (with Confirm Passphrase validation), and **Restore Backup** (into new profile). Updated `App.tsx` sidebar footer to show active user and **Switch Profile / Lock**.
- **Verification**:
  - `npm run test:rust`: **22/22 integration tests passed** (`Compatibility` [4], `Features` [7], `Integration` [2], `Security` [9])
  - `npm run build:rust`, `npm run typecheck`, `npm run build`: **PASSED**
  - `npm run test:ui`: **4/4 files, 18/18 tests passed**
  - `npm run verify:hygiene`: **PASSED**
- **Stop Point**: Committed locally on `main`; NOT pushed and no GitHub Actions run (`Docs/Dev/personal-hub-backup-desktop-v3.json` left untracked).

## 2026-12-29 — Polish, Bug-Fix & Rich Roadmap Upgrade Pass (All 10 Items)
- **1. Startup Show/Hide Password Toggles (`VaultGate.tsx`)**: Added module-top-level `<SecretInput />` with Lucide `Eye`/`EyeOff` toggles on every passphrase, confirmation, backup passphrase, recovery key, and delete-verification input across Sign In, Create Workspace, Recover with Key, Restore Backup, and Delete Account modal.
- **2. Recovery Key Copy Button (`VaultGate.tsx`)**: Added a crisp `Copy` button beside the one-time Base32 Recovery Key with clipboard API + offscreen fallback and `Copied!` check-icon feedback for 2 seconds (cleaned up on unmount).
- **3. Realistic 3-Month Showcase JSON (`Docs/Dev/showcase-3month-internship-demo.json`)**: Updated dataset to a lived-in status mix (`18` Completed, `12` In Progress, `6` On Hold, `5` Not Started, `1` custom `Needs Mentor Feedback`, `4` overdue tasks), recomputed core task rollups & `dependency_status`, added `14` user-created custom dropdown options (`is_preset: 0`, including both used and unused) alongside `85` presets (`2` disabled presets), set `has_completed_tour: true`, and populated `RMP-001` with required, optional branch (`kind: "branch"`), and 2 unconnected exploration nodes.
- **4. Global Input Focus Loss Fix (`Primitives.tsx`, `SettingsScreen.tsx`, `AIAgentScreen.tsx`)**: Fixed the root cause in `ModalDialog` where `[onClose]` in the focus/keydown `useEffect` caused every parent re-render on keystroke to run cleanup + re-focus the Close button. Stored `onClose` in a ref with mount-only `[]` deps, skipped auto-focus if focus is already inside the dialog, targeted `bodyRef` form controls first, stabilized `EvidencePreviewModal` refs, added draft state on numeric `SettingsScreen` inputs, and converted `AIAgentScreen` payload preview to `<ModalDialog />`.
- **5. Rich `roadmap.sh`-Style Roadmap Upgrade (`Roadmap/lib.rs`, `RoadmapScreen.tsx`, `components.css`)**: Added native `{ passive: false }` cursor-centered trackpad pinch-to-zoom (`wheel` + `ctrlKey`/`metaKey`) and two-finger panning; True Fullscreen mode (`Esc` or toggle button, disabled while a modal is open); Undo/Redo stacks (capturing drag snapshots); collapsible segregated outline panel (`Required Path`, `Optional / Branches`, `Unconnected`, `Off-Roadmap Side Quests`) with click-to-pan/center and status badges; rich hover floating node toolbar (`Edit`, `Add Child`, `Add Branch / Child`, `Connect Edge`, `Cycle Status`, `Link Skill/Task`, `Delete`); hover floating edge pill (`Toggle Required / Optional`, `Delete Edge`) with hover bridge/grace timer; and optional-branch dependency handling in `Roadmap/lib.rs`.
- **6. Dropdown Manager by Page + Cross-Page Sync (`Backend/Models/mod.rs`, `DropdownEditorDrawer.tsx`, consumer screens)**: Restructured `DropdownsScreen` into a two-column layout grouped by Page Name (`Task Manager`, `Skills`, `Learning History`, `Diary`, `Planners`) with `Synced with:` badges/callouts. Expanded backend `dropdown_usage_targets` so `priority` counts/merges/reassigns across both `tasks` and `skills`, added `resolveOptionLabel`, and wired live option resolution across `Overview`, `TaskManager`, `Skills`, `LearningHistory`, `Diary`, and `Planners`.
- **7. Disabled "Add Plugin" Button (`PluginsScreen.tsx`)**: Preserved all existing plugin backend/UI code intact while disabling the `"Add Plugin"` header button with static tooltip and visible note: `"Plugin installation is paused until v1 plugins are published."`
- **8. Auto-Start Interactive Tour (`Settings/`, `Database/backup.rs`, `Backend/Controllers/mod.rs`, `App.tsx`)**: Added `has_completed_tour` (`false` default) to `Settings/defaults.json` and `preferences.schema.json`; synced `has_completed_tour: true` on `guide.update` (complete/skip) and non-empty backup restores lacking the key; and auto-launched `DynamicTourOverlay` once on first login for empty workspaces where `has_completed_tour !== true`.
- **9. BYOK AI Provider Config JSON & Friendly HTTP Errors (`Settings/ai_providers.json`, `ErrorHandling/lib.rs`, `AIAgent/Providers/mod.rs`, `Backend/Controllers/mod.rs`, `AIAgentScreen.tsx`, `AI_SETUP_GUIDE.md`, `WRAP_MANIFEST.md`)**: Externalized provider endpoints, headers, cost rates, and editable model lists into `Settings/ai_providers.json` with `models/gemini-3.8-flash` (replacing retired `gemini-2.0-flash`), `gpt-4.1-mini`, and `claude-sonnet-4-6`. Added Gemini `models/...` path normalization, Pre-Flight subscription/network notice banner in the `Keys` tab, and typed plain-English mappings in `ErrorHandling` for `HTTP 401/403`, `402/429`, `404`, and offline/timeout errors.
- **10. Password / Recovery Key Required to Delete Profile (`Backend/Controllers/mod.rs`, `VaultGate.tsx`, `Docs/AI/IPC_CATALOG.md`)**: Hardened `vault.delete_profile` to require cryptographic verification of that profile's passphrase OR Recovery Key with brute-force throttling before deleting `workspace.db`, `vault.json`, `storage/`, and OS Keychain entries.
- **Verification**:
  - `npm run test:rust`: **25/25 integration tests passed** (`Compatibility` [4], `Features` [8], `Integration` [2], `Security` [11])
  - `npm run typecheck`: `Frontend` & `Wrap` strict TypeScript **PASSED**
  - `npm run build`: Vite production build (`sourcemap: false`) + Wrap `tsc` **PASSED**
  - `npm run test:ui`: **4/4 files, 22/22 tests passed** (including real `FramedIpcBridge <-> daily-check-backend` E2E)
  - `npm run verify:hygiene`: **PASSED**
  - Release binaries compiled cleanly (`target/release/` in 30.9s) and atomically synced to `Wrap/bin/` (avoiding Linux `ETXTBSY` from a running instance).
- **Stop Point**: Committed locally on `main`; NOT pushed (`Docs/Dev/personal-hub-backup-desktop-v3.json` left untracked).

## 2026-12-29 — Phase 7: GitHub Actions CI/CD & Cross-Platform Release Pipeline
- **1. Cross-Platform CI Workflow (`.github/workflows/ci.yml`)**:
  - Least-privilege read-only permissions (`permissions: { contents: read }`) and `persist-credentials: false` on `actions/checkout@v4`.
  - Triggers on `push` and `pull_request` to `main` and `release/*` across `ubuntu-latest`, `windows-latest`, and `macos-latest`.
  - Configures SQLCipher native prerequisites per OS (Ubuntu `pkg-config` + `libssl-dev`; Windows `OPENSSL_DIR` + `libcrypto.lib`/`PATH` discovery; macOS native Apple `CommonCrypto`/`Security.framework`), runs `cargo fetch --locked`, `npm ci`, `npm run verify:version`, `npm run build:rust`, `npm run test:rust`, `npm run typecheck`, `npm run build`, `npm run test:ui`, and `npm run verify:hygiene`.
  - Pinned all GitHub Actions consistently to official `actions/*@v4` with zero third-party Marketplace actions.
- **2. Cross-Platform Release Workflow (`.github/workflows/release.yml`)**:
  - Top-level `permissions: {}` with `contents: read` on `verify` and `build-installers` and `contents: write` granted **only** on `publish-release`.
  - Triggers on `v*` tags (e.g., `v1.0.0`) and manual `workflow_dispatch`.
  - `verify`: Full 3-OS CI suite + strict version/tag alignment (`scripts/verify-version.mjs --require-tag`).
  - `build-installers`: Builds native release Rust binaries (`daily-check-backend`, `daily-check-plugin-worker`), verifies macOS Mach-O architectures (`arm64` & `x86_64`), bundles `Frontend/` (`sourcemap: false`) & `Wrap/`, enforces Electron Fuses (`Wrap/fuses.config.cjs` via `scripts/apply-fuses.cjs`), and packages installers via `Wrap/electron-builder.yml` (`windows-x64` NSIS `.exe`, `macos-arm64` `.dmg`, `macos-x64` `.dmg`, `linux-x64` `.AppImage` & `.deb`) with optional/graceful OS code-signing & notarization fallbacks (`CSC_IDENTITY_AUTO_DISCOVERY=false` when secrets are absent).
  - `publish-release`: Collects all 5 installers, generates & dual-verifies `SHA256SUMS.txt`, uploads a unified release bundle workflow artifact, and creates/updates a **Draft GitHub Release** via `gh release` for manual developer review.
- **3. Packaging, Version-Sync & Checksum Tooling (`scripts/`, `Wrap/`, `package.json`)**:
  - Added `scripts/verify-version.mjs` (`npm run verify:version`), `scripts/generate-checksums.mjs` (`npm run checksums:generate` & `npm run checksums:verify`), and `scripts/apply-fuses.cjs` (`afterPack` hook applying `Wrap/fuses.config.cjs`).
  - Updated `scripts/build-rust.mjs` & `scripts/test-rust.mjs` for cross-platform `path.delimiter`, optional `CARGO_BUILD_TARGET`, atomic binary copy, and Windows `libcrypto*.dll` bundling; updated `Testing/Integration/ipc_e2e.test.ts` for Windows `.exe` detection.
  - Updated `Wrap/src/main.ts` (`process.resourcesPath` packaged binary/config lookup without passing `app.asar` as `cwd`) and `Wrap/electron-builder.yml` (`electronVersion`, collision-free `artifactName`, `afterPack`, `!.github/**`, `extraResources`, Linux `.deb` maintainer, macOS `hardenedRuntime`).
- **4. Manifest & Developer Documentation**:
  - Updated `WRAP_MANIFEST.md` (marking `.github/` as `DEV-ONLY` and syncing `scripts/verify-hygiene.mjs` to enforce `!.github/**` & `!scripts/**` parity).
  - Added `Docs/Dev/RELEASE_AND_SIGNING.md` and updated `Docs/Dev/DEVELOPER_SETUP.md`.
- **5. Verification**:
  - `npm run verify:version` (including `--tag v1.0.0 --require-tag`): **PASSED**
  - `npm run typecheck`, `npm run build`, `npm run build:rust`: **PASSED**
  - `npm run test:ui`: **4/4 files, 22/22 tests passed**
  - `npm run test:rust`: **25/25 integration tests passed**
  - `npm run verify:hygiene`: **PASSED**
  - YAML syntax & least-privilege permission assertions across `ci.yml`, `release.yml`, and `Wrap/electron-builder.yml`: **PASSED**
- **Stop Point Respected**: Committed Phase 7 locally on `main`; STOPPED before `git push` or tagging `v1.0.0` (`Docs/Dev/personal-hub-backup-desktop-v3.json` left untracked).

## 2026-12-29 — Windows CI Fix: Plugin Memory/Fuel Error Mapping
- **Fix (`Plugins/lib.rs`)**: Fuel/memory limit traps are now classified from the typed Wasmtime error (`Trap::OutOfFuel` + limiter messages) instead of a blanket mapping. A worker that dies before replying from an OS resource fault (Unix signal or Windows NTSTATUS `0xC...` exit code) now maps to `PluginMemoryExceeded` on all 3 OSes. Test assertion and 32 MiB / fuel caps unchanged. Not reproducible on Linux (passed before and after); Windows verification is pending the next CI run.
- **Test hygiene**: `refuse_symlink` import in `Testing/Security/security_test.rs` gated with `#[cfg(unix)]` (only used in a Unix block).
- **README.md**: Added "For Users (Download & Install)" with v1.0.0 OS/spec table above "For Developers (Build from Source)".
- **Verification**: `npm run test:rust` PASSED; `npm run verify:hygiene` PASSED.
