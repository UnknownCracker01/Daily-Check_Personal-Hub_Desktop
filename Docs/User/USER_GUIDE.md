# Daily Check — Personal Hub (Desktop Edition) User Guide

Welcome to your private, offline-first personal workspace.

## Navigation Groups
The sidebar collapses cleanly to a centered **68px icon rail** with crisp hover tooltips so you always have maximum canvas room.
- **Home**: `Overview` — clickable KPI cards, today's focus, monthly/yearly progress, next unblocked roadmap steps, and 10-day learning activity chart.
- **Plan**: `Task Manager` (horizontal filter bar + List/Cards/Gantt + centered modals) & `Planners` (Weekly capacity planner, Monthly calendar grid, Event add/edit modal).
- **Grow**: `Skills`, `Rubric` (skill selector + read-only criteria + manual prior-knowledge check-offs & file/URL evidence), `Learning History`, and `Roadmap` (visual `roadmap.sh`-style pan/zoom DAG builder with forks, edges, cycle prevention, Undo/Save, and file import/export).
- **Reflect**: `Diary` — warm daily journal with mood filter pills and linked tasks/sessions/events.
- **Intelligence**: `Analytics & Reviews` (interactive Recharts dashboards + editable/deletable frozen monthly/yearly snapshots) & `AI Agent` (BYOK Read Mode, Modify Mode Diff/Undo, Usage Tracker).
- **System**: `Dropdowns` (manage all categories; default presets are edit/disable-only while custom options can be deleted with safe reassignment), `Plugins` (file-based Ed25519 signed Wasmtime bundles), `Settings` (5 Fluent 2 themes, paired JSON + Storage `.zip` backups, health checks), and `Guide`.

## Multi-User Profiles & 90-Day Inactivity Auto-Delete
Each account on this device lives in its own isolated encrypted directory under `workspaces/<workspace_id>/` with a separate SQLCipher database (`workspace.db`), vault header (`vault.json`), attachment vault (`storage/`), and OS Keychain namespace (`byok:<workspace_id>:<provider>`).
- **Profiles / Sign In**: Choose a profile on startup, enter its Master Passphrase, or click **Forgot passphrase? Recover with Key** to reset with your Base32 Recovery Key.
- **Sign Up**: Create a new isolated profile anytime on the same device (with live Confirm Passphrase matching and a one-time Recovery Key).
- **Restore Backup**: Create a brand-new profile directly from a paired Database `.json` (and optional Storage `.zip`) backup.
- **Switch Profile / Lock**: Click **Switch Profile / Lock** in the sidebar footer (or press `Ctrl/Cmd + Shift + L`) to zeroize active keys and return cleanly to the profile picker.
- **Inactivity Auto-Delete (Default: 90 Days)**: Profiles inactive for 90 days are automatically removed on startup along with their encrypted DB, files, and OS Keychain entries, and a one-time notice is shown on the Login screen. Profiles with `<= 14 days` remaining display an **amber countdown badge**. Customize or pause this policy per user in **Settings → Security & Diagnostics → Inactivity Auto-Delete Policy**.

## Local Evidence Attachments
Skills, Learning History, and Rubrics accept **either** a web URL (`http://` / `https://`) **or** a local file (`PDF`, `DOC/DOCX`, `PNG/JPG/WEBP`, `TXT/MD`, up to 25 MiB). Local files are stored privately with random UUID filenames, magic-byte validation, and SHA-256 digests.

## Shortcuts
- `Ctrl/Cmd + K`: Global Instant Search across your workspace.
- `Ctrl/Cmd + Shift + L`: Lock your encrypted workspace immediately.
- `Esc`: Close any centered editing modal cleanly.
