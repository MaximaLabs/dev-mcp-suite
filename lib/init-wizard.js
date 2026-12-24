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

const SUITE_SERVERS = ["project-memory", "devjournal", "checkpoint", "context-pack"];

function buildYamlServerEntry(name) {
  return [
    `  ${name}:`,
    `    command: "npx"`,
    `    args: ["-y", "-p", "${PINNED_PACKAGE}", "${name}-mcp"]`,
  ].join("\n");
}

function validateYamlBasic(raw, configPath) {
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Tabs in indentation are invalid in YAML.
    if (/^\t/.test(line) || /^ +\t/.test(line)) {
      throw new Error(`Refusing to overwrite invalid YAML config (tab indentation on line ${i + 1}): ${configPath}`);
    }

    // Top-level non-comment lines must be a mapping key (or document marker --- / ...).
    if (!/^\s/.test(line) && trimmed !== "---" && trimmed !== "...") {
      if (!/^[A-Za-z0-9_."'/-]+\s*:/.test(line)) {
        throw new Error(`Refusing to overwrite invalid YAML config (syntax error on line ${i + 1}): ${configPath}`);
      }
    }

    // Check unclosed double/single quotes on lines without trailing comment escaping.
    const noComment = line.replace(/\s+#.*$/, "");
    const dq = (noComment.match(/"/g) || []).length;
    if (dq % 2 !== 0) {
      throw new Error(`Refusing to overwrite invalid YAML config (unclosed quote on line ${i + 1}): ${configPath}`);
    }
  }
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

  if (exists && raw.trim().length > 0) {
    validateYamlBasic(raw, configPath);
  }

  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  let nextContent = raw;
  let changed = false;

  if (!exists || raw.trim().length === 0) {
    const block = ["mcp_servers:", ...SUITE_SERVERS.map(buildYamlServerEntry)].join(eol) + eol;
    nextContent = raw ? `${raw.replace(/\s*$/, "")}${eol}${eol}${block}` : block;
    changed = true;
  } else {
    const lines = raw.split(/\r?\n/);
    const headerIdx = lines.findIndex((l) => /^mcp_servers\s*:/.test(l));

    if (headerIdx === -1) {
      const block = ["mcp_servers:", ...SUITE_SERVERS.map(buildYamlServerEntry)].join(eol);
      const trimmedEnd = raw.replace(/\s*$/, "");
      nextContent = `${trimmedEnd}${eol}${eol}${block}${eol}`;
      changed = true;
    } else {
      const headerLine = lines[headerIdx];
      const inlineVal = headerLine.replace(/^mcp_servers\s*:\s*/, "").replace(/\s*#.*$/, "").trim();
      if (inlineVal === "{}" || inlineVal === "null" || inlineVal === "~") {
        lines[headerIdx] = "mcp_servers:";
      } else if (inlineVal !== "") {
        throw new Error(`Refusing to overwrite invalid YAML config (mcp_servers must be a mapping): ${configPath}`);
      }

      let endIdx = lines.length;
      for (let i = headerIdx + 1; i < lines.length; i++) {
        const l = lines[i];
        const t = l.trim();
        if (!t || t.startsWith("#")) continue;
        if (!/^\s/.test(l)) {
          endIdx = i;
          break;
        }
      }

      const blockText = lines.slice(headerIdx + 1, endIdx).join("\n");
      const missing = SUITE_SERVERS.filter(
        (s) => !new RegExp(`^\\s+${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`, "m").test(blockText)
      );

      if (missing.length > 0) {
        const entries = missing.map(buildYamlServerEntry);
        let insertAt = endIdx;
        while (insertAt > headerIdx + 1 && lines[insertAt - 1].trim() === "") {
          insertAt--;
        }
        lines.splice(insertAt, 0, ...entries);
        nextContent = lines.join(eol);
        if (!nextContent.endsWith(eol)) nextContent += eol;
        changed = true;
      }
    }
  }

  if (!changed) return configPath;

  if (exists) await backupFile(configPath);
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, nextContent, { mode: 0o600 });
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
  }

  return { detectedCount: clients.length, results };
}
