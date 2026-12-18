# Contributing

Thanks for helping improve dev-mcp-suite — five local, file-based MCP servers
for solo developers: persistent project memory, session handoff/resume,
git-independent checkpoints, token-efficient briefings, and optional fleet ops.

## Ground rules

- Local-first: no telemetry, no required cloud account, no network calls by
  default. Optional providers must stay opt-in and documented.
- Never commit secrets, tokens, personal data, or real project memory files.
  Use synthetic examples only.
- Keep each server dependency-light and runnable with Node.js >= 18.

## Development

```bash
npm install
npm test
```

Please run the full test suite before opening a pull request and describe
what changed, why, and how you verified it.

## Pull requests

- One focused change per PR.
- Update README/CHANGELOG when behavior or configuration changes.
- New tools or flags need an example in `examples/` or the README.
- Security-sensitive changes (path handling, config writing, update checks)
  need a short threat note in the PR description.

## Issues

Use the issue templates. Include your OS, Node version, MCP client, the
server involved, and a minimal reproduction with synthetic data.
