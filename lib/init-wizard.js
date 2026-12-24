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
import { Document, isMap, parseDocument } from "yaml";

export const SUITE_VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));
    return pkg.version;
  } catch { return "3.6.2"; }
})();
export const PINNED_PACKAGE = `@maximalabs/dev-mcp-suite@${SUITE_VERSION}`;

const SUITE_SERVERS = ["project-memory", "devjournal", "checkpoint", "context-pack"];

async function backupFile(configPath) {
  try {
    const raw = await fs.readFile(configPath);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await fs.writeFile(`${configPath}.bak-${stamp}`, raw, { mode: 0o600 });
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}

async function writeFileAtomic(filePath, content, mode = 0o600) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}`);
  try {
    await fs.writeFile(tmpPath, content, { mode });
    await fs.chmod(tmpPath, mode).catch(() => {});
    await fs.rename(tmpPath, filePath);
  } catch (e) {
    await fs.unlink(tmpPath).catch(() => {});
    throw e;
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
    type: "yaml",
    path: path.join(HOME, ".hermes", "config.yaml"),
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
  for (const s of SUITE_SERVERS) {
    const existing = json.mcpServers[s];
    json.mcpServers[s] = {
      ...(existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {}),
      command: "npx",
      args: ["-y", "-p", PINNED_PACKAGE, `${s}-mcp`]
    };
  }

  await writeFileAtomic(configPath, JSON.stringify(json, null, 2) + "\n", 0o600);
  return configPath;
}

export async function configureYamlClient(configPath) {
  let raw = "";
  let exists = true;
  try {
    raw = await fs.readFile(configPath, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") exists = false;
    else throw e;
  }

  const useCrlf = raw.includes("\r\n");
  let doc;
  if (!exists || raw.trim().length === 0) {
    doc = new Document({});
    if (exists && raw.includes("#")) {
      doc = parseDocument(raw);
    }
  } else {
    doc = parseDocument(raw, { prettyErrors: true });
    if (doc.errors.length > 0) {
      throw new Error(`Refusing to overwrite invalid YAML config: ${configPath} (${doc.errors[0].message})`);
    }
    if (doc.contents !== null && !isMap(doc.contents)) {
      throw new Error(`Refusing to overwrite non-mapping YAML config: ${configPath}`);
    }
    if (doc.contents === null) {
      doc.contents = doc.createNode({});
    }
  }

  let mcpServers = doc.get("mcp_servers", true);
  if (mcpServers === undefined || mcpServers === null || mcpServers.value === null) {
    mcpServers = doc.createNode({});
    doc.set("mcp_servers", mcpServers);
  } else if (!isMap(mcpServers)) {
    throw new Error(`Refusing to overwrite invalid YAML config (mcp_servers must be a mapping): ${configPath}`);
  }

  let changed = !exists || raw.trim().length === 0;
  for (const s of SUITE_SERVERS) {
    if (!mcpServers.has(s)) {
      mcpServers.set(s, doc.createNode({
        command: "npx",
        args: ["-y", "-p", PINNED_PACKAGE, `${s}-mcp`],
      }));
      changed = true;
    }
  }

  if (!changed) return configPath;

  let nextContent = doc.toString({ indent: 2 });
  if (useCrlf) {
    nextContent = nextContent.replace(/\r?\n/g, "\r\n");
  }

  const reparsed = parseDocument(nextContent, { prettyErrors: true });
  if (reparsed.errors.length > 0 || !isMap(reparsed.contents)) {
    throw new Error(`Generated invalid YAML config, aborting write: ${configPath}`);
  }
  const reparsedServers = reparsed.get("mcp_servers", true);
  if (!isMap(reparsedServers) || SUITE_SERVERS.some((s) => !reparsedServers.has(s))) {
    throw new Error(`Generated YAML config failed verification, aborting write: ${configPath}`);
  }

  if (exists) await backupFile(configPath);
  await writeFileAtomic(configPath, nextContent, 0o600);
  return configPath;
}

export async function runInitWizard({ dryRun = false } = {}) {
  const clients = await detectClients();
  const results = [];

  for (const c of clients) {
    try {
      if (c.type === "json") {
        if (!dryRun) {
          await configureJsonClient(c.path);
        }
        results.push({ name: c.name, path: c.path, status: dryRun ? "PREVIEW" : "CONFIGURED 🟢" });
      } else if (c.type === "yaml") {
        if (!dryRun) {
          await configureYamlClient(c.path);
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
    } catch (e) {
      results.push({ name: c.name, path: c.path, status: "ERROR", error: e.message });
    }
  }

  return { detectedCount: clients.length, results };
}
