# BYOK AI Agent Setup Guide

Daily Check supports **Bring Your Own Key (BYOK)** for **Google Gemini**, **OpenAI**, and **Anthropic**.

## How Your API Keys Are Protected
1. Keys are entered in masked password fields and immediately cleared from renderer memory upon saving.
2. Keys are stored solely inside your **OS Keychain** (Windows Credential Manager, macOS Keychain, or Linux Secret Service).
3. Keys are **never** written to SQLite, backups, logs, `localStorage`, or diagnostics. The UI only displays masked endings like `••••a1b2`.

## Read Mode vs. Modify Mode
- **Read Mode**: Assembles read-only context wrapped in `<UNTRUSTED_WORKSPACE_DATA>` delimiters with prompt-injection scanning and an **Outbound Payload Preview**. It has zero write authority.
- **Modify Mode**: Returns closed typed CRUD proposals rendered as **Before/After Diff Cards** with SHA-256 approval digests, 10-minute expiration, revision checks, and **1-click Undo**. Token and cost records in the **Usage Tracker** persist even after an undo.
