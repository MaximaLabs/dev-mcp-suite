---
name: dev-mcp-suite
description: Persistent local-first memory, session handoff/resume journals, git-independent checkpoints, and token-dense codebase context packs via Dev MCP Suite (@maximalabs/dev-mcp-suite). Use at the start and end of non-trivial tasks so agents automatically log progress, recall durable decisions, and avoid repeating work without waiting for user reminders.
---

# Dev MCP Suite Workflow (MCP + Skills)

Follow this lightweight loop on every non-trivial coding, infra, or research task when `project-memory`, `devjournal`, `checkpoint`, or `context-pack` are connected:

## 1. Resume Before Acting
- In the active project directory, call `devjournal.journal_resume` to check the last handoff and recent entries.
- Call `project-memory.memory_recall` for durable architecture or preference decisions relevant to the task.

## 2. Log Progress With a Unique Prefix
- Prefix every free-text title with `[AGENT][project][task-id]` (replace placeholders; reuse the same `task-id` across handoffs).
- Log `START` before major edits, then `DONE` or `BLOCKED` with concrete verification evidence (commands, test counts, HTTP status, commit hash) and any pending work.
- Check for forgotten work periodically with `devjournal.journal_stale_tasks`.

## 3. Save Only Durable Knowledge
- Save lasting architectural decisions with `project-memory.memory_save`.
- Before risky multi-file edits, create a git-independent snapshot with `checkpoint.checkpoint_create`.
- For unfamiliar repos, start with `context-pack.pack_overview` / `pack_search` instead of reading large files blindly.

## 4. Safety & Hygiene
- **Never** log API keys, tokens, passwords, cookies, private personal data, or raw chat transcripts.
- Zero telemetry: all 4 MCP servers run 100% locally via `stdio`.
- If a logging call fails, report the failure honestly rather than claiming it succeeded.
