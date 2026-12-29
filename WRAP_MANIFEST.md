# WRAP_MANIFEST — Installer Ship List vs. Dev-Only Exclusions

This document is the authoritative contract between the build pipeline and `Wrap/electron-builder.yml`. Automated verification (`npm run verify:hygiene`) checks that no excluded artifact leaks into production bundles.

| Path / Artifact | Status | Rationale |
|---|---|---|
| `Wrap/dist/**` (excl. `*.map`) | **SHIPS** | Hardened Electron main, preload, IPC bridge, protocol handler, auto-lock, recovery slots |
| `Frontend/dist/**` (excl. `*.map`) | **SHIPS** | 100% locally bundled React/Vite production UI, CSS themes, Lucide icons, Recharts, local SVGs & user images |
| `Wrap/bin/daily-check-backend` (`.exe` + `libcrypto*.dll` on Win) | **SHIPS** | Compiled release Rust MVC + SQLCipher + Security + Setter + Storage + AIAgent + Roadmap + Rubric + Analytics binary |
| `Wrap/bin/daily-check-plugin-worker` (`.exe` on Win) | **SHIPS** | Isolated out-of-process zero-WASI Wasmtime plugin execution worker |
| `Dropdowns/**/*.json` | **SHIPS** | Externalized preset option lists (`OfficeWorker`, `SchoolStudent`, `CollegeStudent`) and schema |
| `Settings/*.json` | **SHIPS** | Default preferences, preferences schema, AI provider model catalog (`ai_providers.json`), and write-freeze policy configuration |
| `Custom/policy.json` | **SHIPS** | Safe disabled-by-default v1 custom CSS override policy |
| `LICENSE` | **SHIPS** | Open-source license notice |
| `Backend/` | **DEV-ONLY** | Rust source code (compiled into `daily-check-backend`) |
| `Database/` | **DEV-ONLY** | Rust DB/migration/backup source code |
| `Security/` | **DEV-ONLY** | Rust Crypto/Keyring/Middleware/Validators source code |
| `Setter/` | **DEV-ONLY** | Rust JSON schema adapter source code |
| `Storage/` | **DEV-ONLY** | Rust local evidence storage & hardened ZIP archive crate (compiled into `daily-check-backend`) |
| `ErrorHandling/` | **DEV-ONLY** | Rust error handling & redaction source code |
| `AIAgent/` | **DEV-ONLY** | Rust BYOK AI engine source code |
| `Roadmap/` | **DEV-ONLY** | Rust DAG roadmap engine source code |
| `Rubric/` | **DEV-ONLY** | Rust offline rubric engine source code |
| `Analytics/` | **DEV-ONLY** | Rust analytics & review engine source code |
| `Plugins/` | **DEV-ONLY** | Rust plugin host & worker source code |
| `Frontend/src/`, `Frontend/CoreFeatures/`, `Frontend/UI_Design/` | **DEV-ONLY** | Frontend source code (compiled into `Frontend/dist/`) |
| `Wrap/src/`, `Wrap/tsconfig.json` | **DEV-ONLY** | Wrapper source code (compiled into `Wrap/dist/`) |
| `Testing/` | **DEV-ONLY** | Automated Rust & Vitest suites |
| `Docs/AI/` | **DEV-ONLY** | Internal AI agent rules, architecture maps & IPC catalog |
| `Docs/Dev/` | **DEV-ONLY** | Developer contribution documentation |
| `Docs/User/` | **DEV-ONLY** | Shipped separately or bundled as optional offline docs (not required inside app.asar runtime) |
| `AgentLogs/` | **DEV-ONLY** | Append-only engineering & decision log |
| `scripts/` | **DEV-ONLY** | Build, version-sync, Electron Fuses, checksum, and hygiene verification scripts |
| `.github/` | **DEV-ONLY** | GitHub Actions CI & cross-platform release workflow definitions (`ci.yml`, `release.yml`) |
| `.git/`, `node_modules/`, `target/` | **DEV-ONLY** | VCS metadata, build dependencies, compiler intermediates |
| `*.map`, `*.db`, `*.db-wal`, `*.db-shm`, `*.key`, `*.pem`, `*.secret`, `.env*` | **NEVER SHIP** | Sourcemaps, user databases, keys, secrets, environment files |
