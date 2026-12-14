# Anti-re-read: stop re-exploring the project every prompt

Coding agents often re-read the whole project on every prompt —
checking git, opening the same files, thinking — before any real work
starts. A code graph alone does not fix this: without enforcement,
agents still fall back to reading files. dev-mcp-suite adds the
missing layer in the `context-pack` server.

## Tools

| Tool | What it does |
|---|---|
| `pack_index` | Build/update the incremental, commit-aware index at `.dev-mcp/index.json`. Unchanged files are never re-parsed (mtime+size fast path, sha256 confirms changes). HEAD, branch, and dirty files are recorded. |
| `pack_brief` | Compact per-task brief: relevant files, symbols, dependency edges, recorded decisions, git state. Read this **instead of** re-exploring the repo. |
| `pack_enforce` | Idempotently installs graph-first rules into `AGENTS.md`: brief first, full-file reads only with a logged reason. |
| `pack_benchmark` | Honest before/after: files, estimated tokens (chars/4, labelled), and measured seconds — cold full re-read vs warm brief. |

## Workflow

1. Once per repo: `pack_enforce`, add `.dev-mcp/` to `.gitignore`.
2. Every task: `pack_brief` with the task description.
3. Read a full file only when the brief lacks the detail; log why.
4. Record durable decisions as headings/bullets in
   `.dev-mcp/decisions.md`; the next session inherits them via the
   brief instead of re-reading a full PRD.
5. After edits, the next brief re-parses only changed files.

## Honest limits

- Symbol/import extraction is heuristic (regex), not a full parser.
  PHP/Blade, JS/TS, Python, Go, Rust, Java, Ruby, C/C++, shell, Vue,
  and Svelte files are indexed; edges resolve relative imports and
  PHP `use` namespaces by basename.
- Token numbers are chars/4 estimates. Seconds and file counts are
  measured. Run `pack_benchmark` on your repo before quoting savings.
- The index is local and contains file paths/symbols only — no file
  contents, no telemetry.
