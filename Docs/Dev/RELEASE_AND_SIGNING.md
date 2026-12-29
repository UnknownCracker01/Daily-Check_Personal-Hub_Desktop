# Release Pipeline & Code Signing Guide

This guide documents the cross-platform CI/CD pipeline, version synchronization rules, optional OS code-signing secrets, and SHA-256 verification workflow for **Daily Check — Personal Hub (Desktop Edition)**.

---

## 1. Workflows Overview

| Workflow | File | Triggers | Permissions |
|---|---|---|---|
| **CI** | `.github/workflows/ci.yml` | `push` & `pull_request` on `main`, `release/*` | `contents: read` (least privilege) |
| **Cross-Platform Release** | `.github/workflows/release.yml` | `push` tag `v*` (e.g., `v1.0.0`) & `workflow_dispatch` | Top-level `{}`; `contents: write` **only** on `publish-release` |

### Release Jobs (`release.yml`)
1. **`verify`**: Runs full CI across `ubuntu-latest`, `windows-latest`, and `macos-latest` (`build:rust`, `test:rust`, `typecheck`, `build`, `test:ui`, `verify:hygiene`) plus strict version alignment (`scripts/verify-version.mjs`) across `package.json`, `Frontend/package.json`, `Wrap/package.json`, `Cargo.toml`, all 11 workspace crates, and the `v*` git tag.
2. **`build-installers`**: Compiles native release Rust binaries (`daily-check-backend`, `daily-check-plugin-worker`), bundles `Frontend/` (`sourcemap: false`) and `Wrap/`, enforces Electron Fuses (`Wrap/fuses.config.cjs` via `scripts/apply-fuses.cjs`), and packages platform installers with `Wrap/electron-builder.yml`:
   - **Windows (`x64`)**: NSIS `.exe` (`Daily-Check-Personal-Hub-<ver>-win-x64.exe`)
   - **macOS (`arm64`)**: Apple Silicon `.dmg` (`Daily-Check-Personal-Hub-<ver>-mac-arm64.dmg`)
   - **macOS (`x64`)**: Intel `.dmg` (`Daily-Check-Personal-Hub-<ver>-mac-x64.dmg`)
   - **Linux (`x64`)**: `.AppImage` and Debian/Ubuntu `.deb`
3. **`publish-release`**: Downloads all 5 installers, generates `SHA256SUMS.txt` (`scripts/generate-checksums.mjs`), verifies digests with both Node and `sha256sum -c`, uploads a unified `daily-check-release-bundle` workflow artifact, and creates/updates a **Draft GitHub Release** for human review before publishing.

---

## 2. Cutting a New Release

1. Update the semantic version identically in all four manifests:
   - `package.json`
   - `Frontend/package.json`
   - `Wrap/package.json`
   - `Cargo.toml` (`[workspace.package]` -> `version`)
2. Verify version alignment and bundle hygiene locally:
   ```bash
   npm run verify:version
   node scripts/verify-version.mjs --require-tag --tag v1.0.0
   npm run build
   npm run verify:hygiene
   ```
3. Commit to `main`, push `main`, and push an annotated `v*` tag:
   ```bash
   git push -u origin main
   git tag -a v1.0.0 -m "Daily Check — Personal Hub (Desktop Edition) v1.0.0"
   git push origin v1.0.0
   ```
4. Once `Cross-Platform Release` finishes on GitHub Actions, open **GitHub -> Releases**, inspect the generated **Draft** release notes and `SHA256SUMS.txt`, download/smoke-test installers as needed, and click **Publish release**.

---

## 3. Optional Code-Signing & Notarization Secrets

All signing variables are **optional**. When absent, `release.yml` sets `CSC_IDENTITY_AUTO_DISCOVERY=false` (and `resetAdHocDarwinSignature=true` on Apple Silicon fuse flipping) so unsigned test builds succeed cleanly. Add the repository secrets below under **Settings -> Secrets and variables -> Actions** when certificates are ready:

| Secret Name | Platform | Purpose |
|---|---|---|
| `WIN_CSC_LINK` | Windows | Base64-encoded Authenticode `.pfx` / `.p12` certificate |
| `WIN_CSC_KEY_PASSWORD` | Windows | Password unlocking `WIN_CSC_LINK` |
| `MAC_CSC_LINK` | macOS | Base64-encoded `Developer ID Application` `.p12` certificate |
| `MAC_CSC_KEY_PASSWORD` | macOS | Password unlocking `MAC_CSC_LINK` |
| `APPLE_ID` | macOS | Apple Developer account email for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | macOS | App-specific password for Apple notary service |
| `APPLE_TEAM_ID` | macOS | 10-character Apple Developer Team ID |

---

## 4. Generating & Verifying Checksums Locally

```bash
# Generate Wrap/release/SHA256SUMS.txt (or pass a custom directory)
npm run checksums:generate -- Wrap/release

# Verify every artifact against SHA256SUMS.txt
npm run checksums:verify -- Wrap/release
```
