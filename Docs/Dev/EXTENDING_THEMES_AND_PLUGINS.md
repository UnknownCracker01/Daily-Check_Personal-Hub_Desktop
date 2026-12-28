# Extending Themes, Templates & Plugins

## Adding a Built-In Theme
1. Add a `html[data-theme="your-theme"]` block in `Frontend/UI_Design/WebsiteBase/themes.css` defining all surface, text, border, accent, semantic, shadow, and `--chart-1..5` tokens.
2. Register the theme metadata inside `THEMES` in `Frontend/src/types.ts`.
3. Update `Settings/preferences.schema.json` enum values.
4. Verify WCAG 2.2 AA/AAA contrast across cards, tables, inputs, and charts.

## Future Templates
`Frontend/UI_Design/ApplicationBase/` and `Frontend/UI_Design/GameBase/` are cleanly scaffolded placeholders ready for alternate layouts sharing the same `CoreFeatures/` components and IPC contract.

## Authoring Sandboxed Plugins
- Export `run(i64) -> i64` with **zero imports** (no WASI, no host functions).
- Compute `wasm_sha256_hex` and place it inside the plugin manifest JSON alongside `requested_permissions` (`compute:transform` or `summary:format`).
- Sign the **raw UTF-8 manifest bytes** with Ed25519. The host verifies the signature before parsing JSON and runs the module in `daily-check-plugin-worker` with `env_clear()`, 32 MiB memory cap, fuel cap, and 2-second wall-clock timeout.
