# Per-Update Feature Journal Template

Use this template for every feature or function update so codebase changes and real server-load impact remain auditable.

## Metadata
- **Date**: `YYYY-MM-DD`
- **Project / Repo**: `verrysimatupang99/<repo>`
- **PR / Commit**: `#<num>` / `<sha>`
- **Environment**: `local` | `staging` | `prod`

## 1. Codebase
- **Files changed**: `path/to/file`
- **Mechanism**: concise explanation of what happens under the hood.

## 2. Infra & Load Impact (Measured)
| Metric | Before | After | Delta |
| --- | --- | --- | --- |
| CPU / loadavg | — | — | — |
| RAM (MB) | — | — | — |
| Disk / bundle size | — | — | — |
| Latency / HTTP | — | — | — |

## 3. Verification & Rollback
- **Tests**: command + pass/fail count
- **Live check**: URL / endpoint + HTTP status
- **Rollback**: backup path or `git revert <sha>`
