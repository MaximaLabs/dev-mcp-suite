/**
 * Auto-Config Installer Wizard for @maximalabs/dev-mcp-suite.
 * Detects installed AI tools (Codex, Claude Code, Cursor, Windsurf, Hermes, AGY)
 * and configures the 4 MCP servers automatically.
 */

import fs from "fs/promises";
import { spawn } from "child_process";
import path from "path";
import os from "os";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";

export const SUITE_VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));
    return pkg.version;
  } catch { return "3.6.2"; }
})();
export const PINNED_PACKAGE = `@maximalabs/dev-mcp-suite@${SUITE_VERSION}`;

const SUITE_SERVERS = ["project-memory", "devjournal", "checkpoint", "context-pack"];
// The package as npx gets it: without a version, or with another one.
// Without a version all four servers update one shared npx folder at the same
// moment a release comes out, and leave it half installed.
const SUITE_PACKAGE = /^@maximalabs\/dev-mcp-suite(@.*)?$/;

/** Replaces [start, end) parts, last one first so the offsets stay right. */
function replaceRanges(raw, ranges, text) {
  return [...ranges].sort((a, b) => b[0] - a[0]).reduce((s, [start, end]) => s.slice(0, start) + text + s.slice(end), raw);
}

/** Moves the suite servers of a Hermes config to this version; nothing else changes. */
export function pinYaml(raw) {
  const doc = parseDocument(raw, { prettyErrors: false });
  const servers = doc.errors.length === 0 && isMap(doc.contents) ? doc.get("mcp_servers", true) : null;
  if (!isMap(servers)) return raw;
  const old = SUITE_SERVERS.flatMap((s) => {
    const args = isMap(servers.get(s, true)) ? servers.getIn([s, "args"], true) : null;
    return isSeq(args) ? args.items : [];
  }).filter((a) => isScalar(a) && SUITE_PACKAGE.test(a.value) && a.value !== PINNED_PACKAGE);
  return replaceRanges(raw, old.map((a) => a.range), JSON.stringify(PINNED_PACKAGE));
}

/** Moves the suite servers of a Codex config to this version; nothing else changes. */
export function pinToml(raw) {
  let ours = false;
  return raw.split("\n").map((line) => {
    const table = line.match(/^\s*\[\s*([^\]]+?)\s*\]/);
    if (table) {
      const name = table[1].match(/^mcp_servers\s*\.\s*["']?([\w-]+)["']?$/);
      ours = !!name && SUITE_SERVERS.includes(name[1]);
    }
    if (!ours || /^\s*#/.test(line)) return line;
    return line.replace(/(["'])(@maximalabs\/dev-mcp-suite(?:@[^"']*)?)\1/g, (_, quote) => quote + PINNED_PACKAGE + quote);
  }).join("\n");
}

async function resolveWriteTarget(filePath) {
  try {
    const st = await fs.lstat(filePath);
    if (st.isSymbolicLink()) {
      return await fs.realpath(filePath);
    }
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return filePath;
}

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
  const targetPath = await resolveWriteTarget(filePath);
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.tmp-${process.pid}-${Date.now()}`);
  try {
    await fs.writeFile(tmpPath, content, { mode });
    await fs.chmod(tmpPath, mode).catch(() => {});
    await fs.rename(tmpPath, targetPath);
  } catch (e) {
    await fs.unlink(tmpPath).catch(() => {});
    throw e;
  }
}

function buildYamlEntries(names, indent, eol) {
  const pad = " ".repeat(indent);
  const childPad = " ".repeat(indent * 2);
  return names
    .map((s) => `${pad}${s}:${eol}${childPad}command: "npx"${eol}${childPad}args: ["-y", "-p", "${PINNED_PACKAGE}", "${s}-mcp"]`)
    .join(eol);
}

function detectChildIndent(raw, node) {
  if (isMap(node) && node.items.length > 0) {
    const firstKey = node.items[0].key;
    const keyStart = firstKey?.range?.[0];
    if (typeof keyStart === "number") {
      const lineStart = raw.lastIndexOf("\n", keyStart - 1) + 1;
      const prefix = raw.slice(lineStart, keyStart);
      if (/^ +$/.test(prefix)) return prefix.length;
    }
  }
  return 2;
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

async function clientInstalled(client) {
  const parent = path.dirname(client.path);
  // A config that lives directly in $HOME (Claude's ~/.claude.json) must not
  // count as installed just because $HOME exists. Also accept ~/.claude/.
  if (path.resolve(parent) === path.resolve(HOME)) {
    try {
      await fs.access(client.path);
      return true;
    } catch {
      if (client.name !== "Claude Code") return false;
      try {
        await fs.access(path.join(HOME, ".claude"));
        return true;
      } catch {
        return false;
      }
    }
  }
  try {
    await fs.access(parent);
    return true;
  } catch {
    return false;
  }
}

export async function detectClients() {
  const detected = [];
  for (const client of CLIENT_CONFIGS) {
    if (await clientInstalled(client)) detected.push(client);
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

  const original = raw;
  raw = pinYaml(raw);
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  let nextContent = raw;

  if (!exists || raw.trim().length === 0) {
    const block = `mcp_servers:${eol}${buildYamlEntries(SUITE_SERVERS, 2, eol)}${eol}`;
    nextContent = raw ? `${raw}${raw.endsWith("\n") ? "" : eol}${block}` : block;
  } else {
    const doc = parseDocument(raw, { prettyErrors: false });
    if (doc.errors.length > 0) {
      const code = doc.errors[0].code || "YAML_PARSE_ERROR";
      throw new Error(`Refusing to overwrite invalid YAML config (${code}): ${configPath}`);
    }
    if (doc.contents !== null && !isMap(doc.contents)) {
      throw new Error(`Refusing to overwrite non-mapping YAML config: ${configPath}`);
    }

    const pair = isMap(doc.contents)
      ? doc.contents.items.find((it) => it.key?.value === "mcp_servers")
      : undefined;

    if (!pair) {
      const sep = raw.endsWith(eol) ? eol : `${eol}${eol}`;
      nextContent = `${raw}${sep}mcp_servers:${eol}${buildYamlEntries(SUITE_SERVERS, 2, eol)}${eol}`;
    } else {
      const valNode = pair.value;
      const isNullish = valNode === null || valNode === undefined || valNode.value === null;
      if (!isNullish && !isMap(valNode)) {
        throw new Error(`Refusing to overwrite invalid YAML config (mcp_servers must be a mapping): ${configPath}`);
      }

      const missing = SUITE_SERVERS.filter((s) => !isMap(valNode) || !valNode.has(s));
      if (missing.length === 0 && raw === original) return configPath;

      const indent = detectChildIndent(raw, valNode);
      const inserted = buildYamlEntries(missing, indent, eol);

      if (missing.length === 0) {
        nextContent = raw;
      } else if (isNullish || (isMap(valNode) && valNode.flow)) {
        const keyStart = pair.key.range[0];
        const lineStart = raw.lastIndexOf("\n", keyStart - 1) + 1;
        const valEnd = valNode?.range?.[1] ?? pair.key.range[1];
        const lineEnd = raw.indexOf("\n", valEnd);
        const endPos = lineEnd === -1 ? raw.length : lineEnd + 1;
        const existingEntries = isMap(valNode) && valNode.items.length > 0
          ? valNode.items.map((it) => `  ${it.key}: ${it.value}`).join(eol) + eol
          : "";
        nextContent = `${raw.slice(0, lineStart)}mcp_servers:${eol}${existingEntries}${inserted}${eol}${raw.slice(endPos)}`;
      } else {
        const blockEnd = valNode.range[1];
        const before = raw.slice(0, blockEnd);
        const after = raw.slice(blockEnd);
        const lead = before.endsWith("\n") ? "" : eol;
        const trail = after.length === 0 || after.startsWith("\n") || after.startsWith("\r\n") ? "" : eol;
        nextContent = `${before}${lead}${inserted}${trail}${after}`;
      }
    }
  }

  const reparsed = parseDocument(nextContent, { prettyErrors: false });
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

export async function configureTomlClient(configPath) {
  let raw = "";
  try {
    raw = await fs.readFile(configPath, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  let next = pinToml(raw);
  if (!next.includes("[mcp_servers.project-memory]")) {
    const snippet = CLIENT_CONFIGS.find((c) => c.type === "toml").sampleSnippet.trim();
    next = `${next}\n${snippet}\n`;
  }
  if (next === raw) return configPath;
  await backupFile(configPath);
  // Keep the mode the file had: this is the user's own file.
  const mode = await fs.stat(configPath).then((st) => st.mode & 0o777, () => 0o600);
  await writeFileAtomic(configPath, next, mode);
  return configPath;
}

function runNpx(args, timeout) {
  return new Promise((resolve) => {
    // npx is a .cmd file on Windows, which needs a shell. The arguments are constants.
    const child = spawn("npx", args, { stdio: "ignore", timeout, cwd: HOME, shell: process.platform === "win32" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

/**
 * Puts this version in the npx cache once. Otherwise the client starts four
 * servers that all download it at the same moment, which is slow enough for a
 * client to give up on them.
 */
export async function preparePackage({ run = runNpx, env = process.env } = {}) {
  if (env.NO_NETWORK || env.DEV_MCP_NO_PREPARE) return "skipped";
  return (await run(["-y", "-p", PINNED_PACKAGE, "project-memory-mcp", "--version"], 180000)) ? "ready" : "failed";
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
        if (!dryRun) await configureTomlClient(c.path);
        results.push({ name: c.name, path: c.path, status: dryRun ? "PREVIEW" : "CONFIGURED 🟢" });
      }
    } catch (e) {
      results.push({ name: c.name, path: c.path, status: "ERROR", error: e.message });
    }
  }

  return { detectedCount: clients.length, results };
}
