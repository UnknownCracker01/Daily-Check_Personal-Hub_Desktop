# Developer Setup

## Prerequisites
- Rust stable (Edition 2021) with `rustc`/`cargo` (on this machine: `/home/MrAOS/.cargo/bin`).
- Node.js 20+ / npm 10+.
- Note: Use the workspace `target/` dir (configured automatically by `scripts/build-rust.mjs` and `scripts/test-rust.mjs`) so SQLCipher + Wasmtime build cleanly even in space-containing paths.
- A ready-to-import 3-month showcase dataset lives at `Docs/Dev/showcase-3month-internship-demo.json` (never hardcoded in app source).

## Commands
```bash
npm install
npm run build:rust
npm run test:rust
npm run typecheck
npm run test:ui
npm run build
npm run verify:version
npm run verify:hygiene
```

See `Docs/Dev/RELEASE_AND_SIGNING.md` for GitHub Actions CI/CD, cross-platform installer packaging, checksum verification, and optional OS code-signing secrets.
