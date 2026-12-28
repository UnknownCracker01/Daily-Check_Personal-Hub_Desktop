# AGENT_RULES — Mandatory Engineering & Security Governance (14 Rules)

Every AI agent and contributor modifying **Daily Check — Personal Hub (Desktop Edition)** MUST obey all 14 rules below without exception.

1. **Desktop-Only Repository Scope & Single-Tree Git Discipline**:
   Only build inside `Desktop/`. Mobile (Android/iOS) and WorkSpace Hub (web app) are separate repositories and must never be created here. Never create `v1/`, `v2/`, or `v3/` subfolders; use Git branches and tags. Always quote shell paths because the workspace path contains spaces.

2. **Exact Self-Documenting Folder & Strict MVC Layout**:
   Preserve the exact root layout (`Backend/{Models,Views,Controllers}`, `Frontend/{UI_Design,CoreFeatures,public}`, `Database/`, `Setter/`, `Security/{Validators,Middleware,Crypto,Keyring}`, `ErrorHandling/`, `AIAgent/{Providers,ReadMode,ModifyMode,UsageTracker,Permissions}`, `Roadmap/`, `Rubric/`, `Analytics/`, `Dropdowns/{OfficeWorker,SchoolStudent,CollegeStudent}`, `Settings/`, `Plugins/`, `Custom/`, `Testing/{Features,Security,Integration,Compatibility}`, `Wrap/`, `Docs/{AI,User,Dev}`, `AgentLogs/`). Rust code must obey strict MVC boundaries.

3. **100% Offline Bundled — Zero CDNs & Zero Sourcemaps**:
   Never reference external CDNs, remote fonts, remote scripts, or remote stylesheets. Vite must use `base: './'` and `build.sourcemap: false`. Production `Frontend/dist/` and `Wrap/dist/` must contain zero `.map` files.

4. **Single-Owner UI Features — Zero Duplicated Forms**:
   Each screen under `Frontend/CoreFeatures/` owns exactly one domain responsibility. Never duplicate creation forms (such as Add Task) on `Overview/` or other screens; use deep-link navigation to the owner feature instead.

5. **3–7 Independent Defense-in-Depth Layers per Attack Surface**:
   Every attack surface (Local Storage & Vault, IPC & Electron Shell, BYOK AI Agent, Backups/Imports/Setter, Plugins & Extensions) must enforce and test 3–7 independent security layers. Never remove or bypass a layer for convenience.

6. **Zero Plaintext Secrets Outside OS Keychain / Zeroized RAM**:
   Never persist passphrases, recovery keys, AI API keys, or session tokens in SQLite, JSON settings, localStorage, logs, or renderer state. Wrap sensitive key material in `Zeroize`/`ZeroizeOnDrop`/`Zeroizing`. OS Keyring access must run on an isolated thread with a timeout and fail closed. Renderer only sees masked identifiers (e.g., `••••a1b2`).

7. **Private Framed Stdin/Stdout IPC — Zero Open Localhost Ports**:
   Electron Main and `daily-check-backend` communicate strictly via anonymous stdin/stdout pipes framed with a 4-byte big-endian length prefix + UTF-8 JSON (bounded frame size). Never open localhost HTTP/TCP/WebSocket servers in production.

8. **Ask-First Auto-Backup & Mandatory Write-Freeze Lock**:
   Automatic or manual backup/restore operations must always ask the user first with a clear caution notice. While active, engage both backend `WriteFreezeCoordinator` and frontend Write-Freeze banner, blocking all mutations until completion or safe failure.

9. **Safe Schema Migration & Diff Preview via `Setter/`**:
   On every JSON import/restore, run strict bounded JSON parsing (duplicate-key refusal + depth-32 cap), detect schema version mismatch (`v1`, `v2`, `v3`, `v4+`), notify the user of added/removed/renamed columns with a plain-English migration preview, migrate deterministically, and validate strictly against Draft 2020-12 JSON Schema before touching SQLite.

10. **Guarded BYOK AI Read vs. Modify Separation**:
    `ReadMode` has zero write authority by type signature and wraps workspace context in `<UNTRUSTED_WORKSPACE_DATA>` delimiters with injection scanning. `ModifyMode` returns only closed typed CRUD proposals rendered as Before/After Diff Cards requiring explicit approval, SHA-256 digest check, 10-min TTL, `expected_rev` concurrency guard, and deterministic 1-click Snapshot Undo. Usage ledger entries persist even after Undo.

11. **Fluent 2 5-Theme Engine, 12 UI/UX Principles & Responsive Reflow**:
    Support all 5 distinct WCAG AA/AAA themes (`Fluent Warm Light`, `Fluent Warm Dark`, `Fluent Cool Paper`, `Soft Lavender`, `High Contrast Ink`) with distinct surfaces, accents, shadow warmth, and `--chart-1..5` palettes. Enforce all 12 UI/UX principles, use Lucide icons + color redundancy (no hand-drawn Unicode shapes), provide realistic placeholders, and reflow cleanly down to `820×620`.

12. **Data-Driven `Dropdowns/` Presets & Exact Integer Rollups**:
    Never hardcode starter dropdown options in Rust or TSX; load from `Dropdowns/{OfficeWorker,SchoolStudent,CollegeStudent}/preset.json`. Compute analytics and task/skill rollups deterministically with exact integer arithmetic (e.g., minutes, basis points, cents/micro-USD).

13. **Out-of-Process Zero-WASI Plugins & Disabled-by-Default `Custom/` CSS**:
    Verify Ed25519 signatures over raw manifest bytes before JSON parsing. Execute plugins in `daily-check-plugin-worker` with cleared environment, zero WASI/host imports, 32 MiB memory cap, fuel cap, I/O cap, and 2-second wall-clock kill timer. Keep `Custom/` CSS override layer cleanly scaffolded and disabled by default in v1.

14. **Append-Only `AgentLogs/AGENT_LOG.md`, `WRAP_MANIFEST.md` Parity & Full Verification**:
    Consult `AgentLogs/AGENT_LOG.md` when in doubt and append a dated engineering entry after every phase. Keep `WRAP_MANIFEST.md` synchronized with `Wrap/electron-builder.yml`. Do not commit `.db`, `.key`, `.map`, or secret artifacts, and run full test + build + hygiene audits before completing any milestone.
