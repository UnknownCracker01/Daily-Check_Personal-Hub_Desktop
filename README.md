# Daily Check — Personal Hub (Desktop Edition)

Offline-first, locally encrypted personal productivity, learning, diary, planning, and roadmap workspace built with **React + TypeScript + Vite**, a **hardened Electron wrapper**, and a **Rust MVC core** backed by **SQLCipher (AES-256)**.

## For Users (Download & Install)
Download the installer for your OS from the project's **GitHub Releases** page (`v1.0.0`) and verify it against `SHA256SUMS.txt`.

| OS | Minimum version | Architecture | Installer |
|---|---|---|---|
| Windows | Windows 10 21H2+ | x64 | `.exe` (NSIS) |
| macOS | macOS 13+ | arm64 (Apple Silicon) / x64 (Intel) | `.dmg` |
| Linux | Debian 12 / Ubuntu 22.04+ / Fedora 39+ | x64 | `.AppImage` / `.deb` |

Everything runs offline and your data stays encrypted on your device. See `Docs/User/USER_GUIDE.md` for first-run help.

## Key Principles
- **100% Offline Bundled**: Zero CDNs, zero remote fonts/scripts, `sourcemap: false`, strict CSP (`connect-src 'none'`).
- **Private Framed IPC**: Anonymous 4-byte big-endian length-prefixed stdin/stdout pipe between Electron Main and `daily-check-backend` — zero localhost TCP/HTTP ports.
- **Defense-in-Depth Encryption**: SQLCipher AES-256, Argon2id (64 MiB), XChaCha20-Poly1305 AEAD vault & chunked backup envelopes, Base32 checksum recovery key, memory zeroization, and OS Keychain isolation for BYOK AI keys.
- **Fluent 2 5-Theme Engine**: `Fluent Warm Light`, `Fluent Warm Dark`, `Fluent Cool Paper`, `Soft Lavender`, and `High Contrast Ink` (WCAG AA/AAA).
- **15 Single-Owner Modules**: Overview, Task Manager (List/Card/Gantt + 4-part hierarchy + cascade dependencies), Skills, Learning History, Diary, Weekly & Monthly Planners, DAG Roadmaps, 5-level Offline Rubrics, Analytics & Frozen Reviews, Guarded BYOK AI Agent (Read + Modify Diff/Undo + Usage Tracker), Contextual Dropdown Editor, Settings & Auto-Backup, Sandboxed Wasmtime Plugins, Dynamic+Static Guide, and SharedUI.
- **Ask-First Backup & Write-Freeze**: Always asks before automatic backup/restore and locks all mutations with a visible banner while running.
- **Setter JSON Migrator**: Detects schema version mismatches on import (`v1`, `v2`, `v3`, `v4+`), previews added/removed/renamed fields, safely migrates, and validates with Draft 2020-12 JSON Schema.

## Repository Scope
This repository contains **only** the `Desktop/` edition. Mobile (Android/iOS) and WorkSpace Hub (web app) live in separate repositories.

## Exact Workspace Layout
See [Docs/AI/ARCHITECTURE_MAP.md](Docs/AI/ARCHITECTURE_MAP.md) and [WRAP_MANIFEST.md](WRAP_MANIFEST.md) for the complete layout and shipping manifest.

## For Developers (Build from Source)
Note: The path may contain spaces — always quote paths in shell commands.

```bash
# Rust toolchain & space-safe target directory
export PATH="/home/MrAOS/.cargo/bin:$PATH"
export CARGO_TARGET_DIR=/tmp/daily-check-desktop-target

# Build & test Rust workspace
cargo test --workspace
cargo build --workspace --release

# Install & verify JS/TS workspaces
npm install
npm run typecheck
npm run test:ui
npm run build
npm run verify:hygiene
```

## Documentation
- User Guides: `Docs/User/` (`USER_GUIDE.md`, `BACKUP_AND_RECOVERY.md`, `AI_SETUP_GUIDE.md`)
- Developer Guides: `Docs/Dev/` (`DEVELOPER_SETUP.md`, `MVC_CONTRIBUTION_GUIDE.md`, `EXTENDING_THEMES_AND_PLUGINS.md`)
- AI Agent Governance: `Docs/AI/` (`AGENT_RULES.md`, `ARCHITECTURE_MAP.md`, `IPC_CATALOG.md`)
- Engineering Log: `AgentLogs/AGENT_LOG.md`
