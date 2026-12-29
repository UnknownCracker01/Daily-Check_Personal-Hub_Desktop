# IPC_CATALOG — Closed Operation Allowlist

All operations traverse `window.dailyCheckHub.invoke(op, payload)` -> Electron Main (`ALLOWED_IPC_OPS`) -> framed stdin/stdout pipe -> `Security::Middleware::allowlist` -> `Backend/Controllers`.

## Public Vault Ops (No session token required)
- `vault.status` — check device profile list (`profiles`), one-time expired cleanup `removal_notices`, initialization, lock state, write-freeze state, and recovery slot info (runs startup 90-day inactivity cleanup)
- `vault.create` — create isolated per-user SQLCipher workspace under `workspaces/<workspace_id>/` + `vault.json` + register in `workspaces/registry.json` (`0600`) + return one-time Base32 Recovery Key
- `vault.unlock` — derive KDF + unwrap target profile's `vault.json` (`workspace_id` optional; defaults to most recent) with per-profile throttled backoff, update `last_unlocked_ms`, and issue RAM session token
- `vault.recover` — unwrap target profile via Base32 Recovery Key, rotate passphrase/recovery key (`key_epoch + 1`), update `last_unlocked_ms`
- `vault.delete_profile` — permanently delete a profile's `workspaces/<workspace_id>/` folder, purge `byok:<workspace_id>:*` OS Keychain entries, and remove from `registry.json` (requires `confirm_delete: true` AND cryptographic verification via that profile's `passphrase` or `recovery_key`, throttled against brute force; locks immediately if deleting active profile)
- `vault.dismiss_notices` — clear acknowledged one-time expired-profile removal notices from `workspaces/registry.json`
- `vault.create_and_restore` — pre-validate and restore a paired Database `.json` + optional Evidence Storage `.zip` into a brand-new isolated profile under Write-Freeze
- `vault.inspect_backup` — inspect & `Setter/` migrate-preview a portable JSON backup (or encrypted envelope metadata)
- `vault.restore_from_backup` — restore workspace from backup with explicit confirmation token
- `diagnostics.redacted` — return redacted diagnostic bundle safe for support sharing

## Authenticated Read Ops (Session token required, allowed during Write-Freeze)
- `vault.lock` — zeroize RAM master key, rotate/clear session token
- `overview.get` — KPIs, today's focus summary, upcoming events, unblocked roadmap steps, 10-day activity
- `tasks.list` — list tasks with filters, sort, hierarchy rollups, and dependency status
- `tasks.preview_cascade` — preview topological finish-to-start date cascade move
- `skills.list` — list skills with rolled-up hours & last practiced
- `rubric.get` — get 5-level rubric packs & contiguous evidence evaluation
- `learning.list` — list chronological learning history records
- `diary.get_by_date` — fetch diary entry + soft linked tasks & sessions for civil date
- `diary.list` — search/list past diary entries with snippets
- `planners.weekly.get` — fetch ISO-week planner respecting `weekStart`, workload alert, events & due tasks
- `planners.monthly.get` — fetch monthly calendar grid, goals, focus skills & due tasks
- `roadmaps.list` — list roadmaps with DAG validation, topological layers, closure warnings & unblocked queue
- `analytics.dashboard` — exact-integer Recharts datasets & streaks
- `analytics.reviews.list` — list frozen Monthly/Yearly review snapshots
- `dropdowns.list` — list dropdown options by category (with usage counts)
- `settings.get` — read preferences, theme, density, backup schedule & `Custom/` policy status
- `plugins.list` — list installed plugins, publisher pins & permission grants
- `search.global` — instant global search across tasks, skills, diary, learning, roadmaps & planners
- `ai.status` — provider masked key statuses (`••••a1b2`), never raw keys
- `ai.read.preview_payload` — inspect exact `<UNTRUSTED_WORKSPACE_DATA>` payload before sending
- `ai.usage.summary` — token, request, estimated cost ledger & recent AI activity
- `ai.proposals.list` — list pending/applied/undone Modify Mode proposals
- `backup.inspect` — inspect backup file with `Setter/` migration preview
- `write_freeze.status` — read active Write-Freeze state
- `storage.status` / `storage.list` / `storage.get_meta` / `storage.preview` / `storage.resolve_open_path` — inspect/verify local evidence files (`0700`/`0600` + SHA-256)
- `roadmaps.export` — export roadmap DAG as safe JSON or Markdown
- `guide.status` — read Dynamic Guide tour completion/skip state

## Authenticated Mutating Ops (Session token required, BLOCKED during Write-Freeze)
- `vault.change_passphrase` / `vault.rotate_recovery_key`
- `tasks.create` / `tasks.update` / `tasks.duplicate` / `tasks.archive` / `tasks.delete` / `tasks.apply_cascade`
- `skills.create` / `skills.update` / `skills.archive` / `skills.restore` / `skills.delete`
- `rubric.update_progress` — persist manual level check-offs/evidence (rejects criteria rule tampering)
- `learning.create` / `learning.update` / `learning.delete`
- `diary.upsert` / `diary.archive` / `diary.delete`
- `events.create` / `events.update` / `events.delete`
- `planners.weekly.upsert` / `planners.weekly.delete` / `planners.monthly.upsert` / `planners.monthly.delete`
- `roadmaps.create` / `roadmaps.update` / `roadmaps.activate` / `roadmaps.import` / `roadmaps.fork` / `roadmaps.update_node_mapping` / `roadmaps.add_side_quest` / `roadmaps.toggle_side_quest` / `roadmaps.archive` / `roadmaps.delete`
- `analytics.reviews.freeze` / `analytics.reviews.delete`
- `dropdowns.add` / `dropdowns.rename` / `dropdowns.reorder` / `dropdowns.toggle_active` / `dropdowns.merge` / `dropdowns.delete` (custom only; presets protected)
- `storage.attach_file` / `storage.delete_file`
- `settings.update` / `guide.update`
- `ai.key.save` / `ai.key.remove` / `ai.key.test`
- `ai.read.ask` / `ai.modify.propose` / `ai.modify.approve` / `ai.modify.reject` / `ai.modify.undo`
- `plugins.install` / `plugins.set_grants` / `plugins.revoke` / `plugins.delete` / `plugins.run`
- `backup.export` / `backup.restore` / `storage.export_zip` / `storage.import_zip` (requires explicit Ask-First confirmation token; acquires `WriteFreezeLease`)
