# Backup, Recovery & Setter Migration Guide

## First-Time Recovery Key
When you create a workspace, Daily Check shows a **Base32 checksummed Recovery Key** once. Write it down or store it in offline secure media. If you forget your passphrase, use the **Recover** tab on the lock screen to unwrap your vault and rotate to a new passphrase and Recovery Key.

## Ask-First Auto-Backup & Write-Freeze
- Automatic and manual backups **always ask first** before running.
- While a backup or restore runs, **Write-Freeze** engages across both backend and UI, displaying a warning banner and pausing all edits so the snapshot is consistent.
- Default exports are encrypted with **Argon2id + chunked XChaCha20-Poly1305**. Plaintext JSON is only exported if you explicitly opt in.

## Restoring Older or Newer Backups via Setter
When you import a JSON backup from an older (`v1`/`v2`) or newer (`v4+`) schema version, **Setter** automatically detects added, removed, and renamed columns (such as `daily_logs` → `diary_entries` or `estimated_hours` → `estimated_minutes`), displays a plain-English migration preview, validates against Draft 2020-12 JSON Schema, and only restores after you confirm.
