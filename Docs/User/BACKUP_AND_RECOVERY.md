# Backup, Recovery & Paired Evidence Storage Guide

## First-Time Setup & Recovery Key
When you create a workspace, enter and confirm your Master Passphrase (12+ characters with live match validation and eye mask toggle). Daily Check shows a **Base32 checksummed Recovery Key** once — store it safely offline.

## Always Back Up BOTH Files Together
Whenever exporting or restoring, keep these **two files paired** in the same offline folder:
1. **Database Backup (`.json`)** — holds all structured records (tasks, skills, learning history, diary, planners, roadmaps, rubrics, reviews, settings) and `storage://` file links. Encrypted by default with **Argon2id + chunked XChaCha20-Poly1305**.
2. **Evidence Storage Archive (`.zip`)** — holds all locally attached PDFs, DOC/DOCX files, images, and TXT/MD notes along with SHA-256 integrity manifests.

During any export or restore, **Write-Freeze** automatically pauses edits so both snapshots stay consistent. Importing a `.zip` verifies CRC-32 checksums, SHA-256 digests, magic-byte headers, symlink rejection, and Zip-Slip path traversal protection.

## Multi-User Isolation, Account Deletion & Inactivity Auto-Delete
- Every profile is isolated under `workspaces/<workspace_id>/` (`0700`/`0600`) with its own `workspace.db`, `vault.json`, `storage/`, and OS Keychain prefix (`byok:<workspace_id>:<provider>`).
- The device-level metadata index `workspaces/registry.json` (`0600`) stores **only** non-secret metadata: `workspace_id`, `display_name`, `preset`, `last_unlocked_ms`, `inactivity_delete_days`, and `auto_delete_enabled`.
- **Restore Backup into New Profile**: From the startup **Restore Backup** tab, pick your `.json` backup and optional `.zip` Storage archive, choose a new profile name and passphrase, and restore without overwriting other accounts on the device.
- **Manual Delete Account**: Click the trash icon next to any profile on the Login screen and confirm permanent deletion. Encrypted data cannot be recovered once deleted without an offline backup.
- **90-Day Inactivity Auto-Delete**: Enabled by default (`90` days). Profiles inactive at or beyond their threshold are permanently removed on startup, and a one-time plain-English notice appears on the Login screen. Change the day threshold (`1–3650`) or turn it off per user in **Settings → Security & Diagnostics**.

## 3-Month Internship Showcase Demo
To preview every chart, streak, planner, roadmap, and frozen review in one click, unlock or create a workspace, open **Settings → Paired Backup & Restore → Import Database (.json)**, and select:
`Docs/Dev/showcase-3month-internship-demo.json`
