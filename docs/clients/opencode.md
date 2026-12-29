# OpenCode Setup

Run this once with OpenCode closed:

```bash
npx -y @maximalabs/dev-mcp-suite@latest init
```

`init` writes to the global config in `~/.config/opencode`, or in `$XDG_CONFIG_HOME/opencode` or `$OPENCODE_CONFIG_DIR` when one of those is set:

- It updates the suite servers where they already are, in `opencode.json` and `opencode.jsonc`.
- It adds missing servers to `opencode.jsonc` when that file exists, else to `opencode.json`.
- It keeps comments, other servers and servers you turned off, and makes a backup before it changes a file.
- In `config.json`, which only OpenCode 1 reads, it changes nothing but the version. A suite server with a command of its own stays there, and `init` tells you, because OpenCode 2 does not see it.

Check the result with `opencode mcp list`. All four servers should be connected. The first check can show `pending` for a few seconds.

## Manual setup

Every OpenCode version reads this form:

```json
{
  "mcp": {
    "project-memory": { "type": "local", "command": ["npx", "-y", "-p", "@maximalabs/dev-mcp-suite@<version>", "project-memory-mcp"] },
    "devjournal": { "type": "local", "command": ["npx", "-y", "-p", "@maximalabs/dev-mcp-suite@<version>", "devjournal-mcp"] },
    "checkpoint": { "type": "local", "command": ["npx", "-y", "-p", "@maximalabs/dev-mcp-suite@<version>", "checkpoint-mcp"] },
    "context-pack": { "type": "local", "command": ["npx", "-y", "-p", "@maximalabs/dev-mcp-suite@<version>", "context-pack-mcp"] }
  }
}
```

OpenCode 2 also has its own form, with the servers inside `mcp.servers`. When your file has `mcp.servers`, put the entries there. `init` does the same.

Always name an exact version. See the README for the reason.

`init` does not change project configs or a file named by `OPENCODE_CONFIG`.
