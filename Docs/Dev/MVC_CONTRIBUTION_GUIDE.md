# MVC Contribution Guide

The Rust core under `Backend/` enforces strict MVC separation:
- `Backend/Models/`: Domain invariants, 4-part task hierarchy & rollups, finish-to-start dependencies, skills/learning totals, diary, planners, dropdown merge logic.
- `Backend/Views/`: Read-only projections (`OverviewView`, `RoadmapView`, `DiaryDayBundle`, `SearchHit`) formatted for Frontend consumption.
- `Backend/Controllers/`: IPC request routing, auth/write-freeze middleware enforcement, and delegation to domain crates (`Database`, `Security`, `Setter`, `Roadmap`, `Rubric`, `Analytics`, `Plugins`, `AIAgent`).

When adding a new IPC operation, register it in **all three** places:
1. `Security/Middleware/allowlist.rs`
2. `Wrap/src/ipcBridge.ts` (`ALLOWED_IPC_OPS`)
3. `Docs/AI/IPC_CATALOG.md`
