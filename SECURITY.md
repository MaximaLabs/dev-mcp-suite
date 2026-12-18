# Security Policy

## Supported versions

Only the latest published release receives security fixes.

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's
private vulnerability reporting for this repository
(Security tab -> Report a vulnerability) with:

- affected server/tool and version,
- a minimal reproduction using synthetic data only,
- impact and any suggested fix.

We aim to acknowledge reports within a few days. Please do not include real
secrets, tokens, or personal project data in reports.

## Scope notes

dev-mcp-suite is local-first and file-based. Treat memory/checkpoint files
as sensitive: they may contain project context. Optional network providers
are opt-in; review `.env.example` before enabling them.
