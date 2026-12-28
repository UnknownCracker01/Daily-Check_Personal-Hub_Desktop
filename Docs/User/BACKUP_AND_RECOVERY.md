# Backup, Recovery & Paired Evidence Storage Guide

## First-Time Setup & Recovery Key
When you create a workspace, enter and confirm your Master Passphrase (12+ characters with live match validation and eye mask toggle). Daily Check shows a **Base32 checksummed Recovery Key** once — store it safely offline.

## Always Back Up BOTH Files Together
Whenever exporting or restoring, keep these **two files paired** in the same offline folder:
1. **Database Backup (`.json`)** — holds all structured records (tasks, skills, learning history, diary, planners, roadmaps, rubrics, reviews, settings) and `storage://` file links. Encrypted by default with **Argon2id + chunked XChaCha20-Poly1305**.
2. **Evidence Storage Archive (`.zip`)** — holds all locally attached PDFs, DOC/DOCX files, images, and TXT/MD notes along with SHA-256 integrity manifests.

During any export or restore, **Write-Freeze** automatically pauses edits so both snapshots stay consistent. Importing a `.zip` verifies CRC-32 checksums, SHA-256 digests, magic-byte headers, symlink rejection, and Zip-Slip path traversal protection.

## 3-Month Internship Showcase Demo
To preview every chart, streak, planner, roadmap, and frozen review in one click, unlock or create a workspace, open **Settings → Paired Backup & Restore → Import Database (.json)**, and select:
`Docs/Dev/showcase-3month-internship-demo.json`
