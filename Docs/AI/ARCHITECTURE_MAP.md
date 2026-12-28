# ARCHITECTURE_MAP — Crate, Module & Data-Flow Reference

## Rust Workspace Dependency Graph
```text
ErrorHandling  (leaf: typed ErrorCode, AppError, friendly messages, redactor)
     ▲
Security       (Crypto, Validators, Middleware, Keyring)
     ▲
  ├── Setter   (Schema v3 Draft 2020-12, v1/v2/v4+ column diff & migrator)
  ├── Storage  (private 0700/0600 UUID evidence store, SHA-256 checks, safe PKZIP Store/Deflate)
  ├── Roadmap  (DAG validation, topo layers, visual coordinates, MD/JSON import/export, fork, side-quests)
  ├── Rubric   (5-level read-only rubric packs, manual prior-knowledge overrides & evidence evaluator)
  ├── Analytics(exact-integer metrics, trends, streaks, frozen monthly/yearly reviews)
  └── Plugins  (Ed25519 raw-byte verifier, out-of-process zero-WASI Wasmtime worker)
     ▲
Database       (SQLCipher AES-256, 17 tables, seeders, UndoManager, BackupManager, WriteFreeze)
     ▲
AIAgent        (Providers [Gemini/OpenAI/Anthropic], ReadMode, ModifyMode, UsageTracker, Permissions)
     ▲
Backend        (strict MVC: Models/, Views/, Controllers/ + framed stdin/stdout IPC binary)
```

## Runtime Process Architecture
```text
[React/TS Renderer in Electron Sandbox]
   │  app://hub (strict CSP: connect-src 'none')
   │  window.dailyCheckHub.invoke(op, payload)  (frozen contextBridge preload)
   ▼
[Electron Main Process (Wrap/)]
   │  Validates mainFrame + origin + closed ALLOWED_IPC_OPS
   │  Injects RAM-only 256-bit session token (zeroed on lock/exit)
   │  Anonymous stdin/stdout pipe (4-byte BE length + UTF-8 JSON, <= 2 MiB)
   ▼
[daily-check-backend (Rust MVC + SQLCipher)]
   ├── Reads/writes encrypted SQLCipher DB (0700/0600, WAL, FULL sync)
   ├── Accesses OS Keychain via isolated thread + 4s timeout (BYOK AI keys only)
   ├── HTTPS-only allowlisted egress when user invokes AI Read/Modify/Test
   └── Spawns daily-check-plugin-worker (env_clear, zero WASI, 32 MiB/fuel/2s kill)
```
