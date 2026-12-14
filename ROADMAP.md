# Roadmap

Maintained by Verry Simatupang (primary maintainer). Issues and
Discussions are the triage queue; merges stay human-approved.

## Now
- Land the open, CI-green PR queue in order: OSS readiness
  (contributing, security policy, templates), security hardening,
  troubleshooting guide, README/positioning cleanup, then the
  anti-re-read index (see `docs/anti-reread.md` once merged).
- Keep GitHub Releases in sync with npm versions.

## Next
- Regression fixtures across MCP clients (Codex, Claude Code, Cursor).
- Publish anti-re-read benchmark results from real repositories
  (files / estimated tokens / measured seconds, method included).
- Release checklist automation.

## Later
- Evaluate project-memory as flagship entry point, suite as umbrella.
- Optional hosted/team features only if local-first core stays intact.

## Non-goals
- Telemetry, accounts, or a required cloud backend.
- Renaming the npm package (would break existing installs).
