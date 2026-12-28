# Developer Setup

## Prerequisites
- Rust stable (Edition 2021) with `rustc`/`cargo` (on this machine: `/home/MrAOS/.cargo/bin`).
- Node.js 20+ / npm 10+.
- Note: Use `CARGO_TARGET_DIR=/tmp/daily-check-desktop-target` when workspace paths contain spaces.

## Commands
```bash
npm install
npm run build:rust
npm run test:rust
npm run typecheck
npm run test:ui
npm run build
npm run verify:hygiene
```
