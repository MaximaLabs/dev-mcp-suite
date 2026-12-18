/**
 * Auto-Config Installer Wizard for @maximalabs/dev-mcp-suite.
 * Detects installed AI tools (Codex, Claude Code, Cursor, Windsurf, Hermes, AGY)
 * and configures the 4 MCP servers automatically.
 */

import fs from "fs/promises";
import path from "path";
import os from "os";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";

export const SUITE_VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));
    return pkg.version;
  } catch { return "3.6.2"; }
})();
export const PINNED_PACKAGE = `@maximalabs/dev-mcp-suite@${SUITE_VERSION}`;

async function backupFile(configPath) {
  try {
    const raw = await fs.readFile(configPath);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await fs.writeFile(`${configPath}.bak-${stamp}`, raw, { mode: 0o600 });
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}

const HOME = os.homedir();

export const CLIENT_CONFIGS = [
  {
    name: "Codex CLI",
    type: "toml",
    path: path.join(HOME, ".codex", "config.toml"),
    sampleSnippet: `
[mcp_servers.project-memory]
command = "npx"
args = ["-y", "-p", "@maximalabs/dev-mcp-suite@${SUITE_VERSION}", "project-memory-mcp"]

[mcp_servers.devjournal]
command = "npx"
args = ["-y", "-p", "@maximalabs/dev-mcp-suite@${SUITE_VERSION}", "devjournal-mcp"]

[mcp_servers.checkpoint]
command = "npx"
args = ["-y", "-p", "@maximalabs/dev-mcp-suite@${SUITE_VERSION}", "checkpoint-mcp"]

[mcp_servers.context-pack]
command = "npx"
args = ["-y", "-p", "@maximalabs/dev-mcp-suite@${SUITE_VERSION}", "context-pack-mcp"]
`
  },
  {
    name: "Claude Code",
    type: "json",
    path: path.join(HOME, ".claude.json"),
  },
  {
    name: "Cursor",
    type: "json",
    path: path.join(HOME, ".cursor", "mcp.json"),
  },
  {
    name: "Windsurf",
    type: "json",
    path: path.join(HOME, ".codeium", "windsurf", "mcp_config.json"),
  },
  {
    name: "Hermes Agent",
    type: "json",
    path: path.join(HOME, ".hermes", "config.json"),
  },
  {
    name: "Antigravity CLI",
    type: "json",
    path: path.join(HOME, ".gemini", "antigravity-cli", "mcp_servers.json"),
  }
];

export async function detectClients() {
  const detected = [];
  for (const client of CLIENT_CONFIGS) {
    try {
      await fs.access(path.dirname(client.path));
      detected.push(client);
    } catch {}
  }
  return detected;
}

export async function configureJsonClient(configPath) {
  let json = {};
  let exists = true;
  try {
    const raw = await fs.readFile(configPath, "utf8");
    try { json = JSON.parse(raw); }
    catch { throw new Error(`Refusing to overwrite invalid JSON config: ${configPath}`); }
    if (!json || typeof json !== "object" || Array.isArray(json)) {
      throw new Error(`Refusing to overwrite non-object JSON config: ${configPath}`);
    }
  } catch (e) {
    if (e.code === "ENOENT") exists = false;
    else throw e;
  }
  if (exists) await backupFile(configPath);

  json.mcpServers = json.mcpServers || {};
  const servers = ["project-memory", "devjournal", "checkpoint", "context-pack"];
  for (const s of servers) {
    const existing = json.mcpServers[s];
    json.mcpServers[s] = {
      ...(existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {}),
      command: "npx",
      args: ["-y", "-p", PINNED_PACKAGE, `${s}-mcp`]
    };
  }

  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, JSON.stringify(json, null, 2) + "\n", { mode: 0o600 });
  await fs.chmod(configPath, 0o600).catch(() => {});
  return configPath;
}

export async function runInitWizard({ dryRun = false } = {}) {
  const clients = await detectClients();
  const results = [];

  for (const c of clients) {
    if (c.type === "json") {
      if (!dryRun) {
        await configureJsonClient(c.path);
      }
      results.push({ name: c.name, path: c.path, status: dryRun ? "PREVIEW" : "CONFIGURED 🟢" });
    } else if (c.type === "toml") {
      let content = "";
      try {
        content = await fs.readFile(c.path, "utf8");
      } catch {}

      if (!content.includes("[mcp_servers.project-memory]") && !dryRun) {
        await backupFile(c.path);
        await fs.mkdir(path.dirname(c.path), { recursive: true });
        await fs.appendFile(c.path, "\n" + c.sampleSnippet.trim() + "\n");
      }
      results.push({ name: c.name, path: c.path, status: dryRun ? "PREVIEW" : "CONFIGURED 🟢" });
    }
  }

  return { detectedCount: clients.length, results };
}
