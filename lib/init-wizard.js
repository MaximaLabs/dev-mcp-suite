/**
 * Auto-Config Installer Wizard for @maximalabs/dev-mcp-suite.
 * Detects installed AI tools (Codex, Claude Code, Cursor, Windsurf, Hermes, AGY, OpenCode)
 * and configures the 4 MCP servers automatically.
 */

import fs from "fs/promises";
import { spawn } from "child_process";
import path from "path";
import os from "os";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { isDeepStrictEqual } from "util";
import jsonc from "jsonc-parser";
import { isAlias, isMap, isScalar, isSeq, parseDocument } from "yaml";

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
const SUITE_PACKAGE = /^(-p=|--package=)?@maximalabs\/dev-mcp-suite(?:@.*)?$/;

/** The same npx argument with this version, or null when there is nothing to change. */
function pinArgument(value) {
  const match = typeof value === "string" && value.match(SUITE_PACKAGE);
  const next = match && `${match[1] || ""}${PINNED_PACKAGE}`;
  return next && next !== value ? next : null;
}

/** Replaces the parts of a text given as [start, end, new text]; the rest stays byte for byte. */
function replaceParts(raw, parts) {
  return [...parts].sort((a, b) => b[0] - a[0]).reduce((text, [start, end, next]) => text.slice(0, start) + next + text.slice(end), raw);
}

/** Moves the suite servers of a Hermes config to this version; nothing else changes. */
export function pinYaml(raw) {
  const doc = parseDocument(raw, { prettyErrors: false });
  const servers = doc.errors.length === 0 && isMap(doc.contents) ? doc.get("mcp_servers", true) : null;
  if (!isMap(servers)) return raw;
  const parts = [];
  for (const name of SUITE_SERVERS) {
    const args = isMap(servers.get(name, true)) ? servers.getIn([name, "args"], true) : null;
    for (const item of isSeq(args) ? args.items : []) {
      // An alias is replaced where it is used: its anchor can belong to another server.
      const node = isAlias(item) ? item.resolve(doc) : item;
      const next = isScalar(node) ? pinArgument(node.value) : null;
      if (next) parts.push([item.range[0], item.range[1], JSON.stringify(next)]);
    }
  }
  return replaceParts(raw, parts);
}

const TOML_TOKEN = /#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[[\]{}\n]/g;

/**
 * Moves the suite servers of a Codex config to this version. Only whole strings
 * inside the `args` array of a suite server count: a comment, an env value or
 * another server that mentions the package is not ours to change.
 */
export function pinToml(raw) {
  const parts = [];
  let depth = 0;
  let ours = false;
  let inArgs = false;
  const startLine = (at) => {
    if (depth > 0) return;
    const line = raw.slice(at, raw.indexOf("\n", at) === -1 ? raw.length : raw.indexOf("\n", at));
    if (/^\s*\[/.test(line)) {
      const name = line.match(/^\s*\[\s*mcp_servers\s*\.\s*["']?([\w-]+)["']?\s*\]/);
      ours = !!name && SUITE_SERVERS.includes(name[1]);
    }
    inArgs = ours && /^\s*(?:args|"args"|'args')\s*=\s*\[/.test(line);
  };
  startLine(0);
  for (const { 0: token, index } of raw.matchAll(TOML_TOKEN)) {
    if (token === "\n") startLine(index + 1);
    else if (token === "[" || token === "{") depth++;
    else if (token === "]" || token === "}") depth = Math.max(0, depth - 1);
    else if (inArgs && depth === 1 && /^(["'])(?!\1\1)/.test(token)) {
      const next = pinArgument(token.slice(1, -1));
      if (next) parts.push([index, index + token.length, token[0] + next + token[0]]);
    }
  }
  return replaceParts(raw, parts);
}

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);

/** Reads JSON with comments and trailing commas. The error never quotes the file. */
function parseJsonc(raw, configPath) {
  const errors = [];
  const value = jsonc.parse(raw, errors, { allowTrailingComma: true });
  if (errors.length > 0) throw new Error(`Refusing to overwrite invalid JSON config: ${configPath}`);
  if (!isObject(value) || (value.mcp !== undefined && !isObject(value.mcp))) {
    throw new Error(`Refusing to overwrite non-object JSON config: ${configPath}`);
  }
  return value;
}

/**
 * The places where an OpenCode config can hold servers. OpenCode 2 has its own
 * `mcp.servers`; the older `mcp.<name>` works in every version.
 */
function openCodePlaces(config) {
  const places = [["mcp"]];
  // OpenCode 1 allows a server that is itself named "servers".
  if (isObject(config.mcp?.servers) && typeof config.mcp.servers.type !== "string") places.push(["mcp", "servers"]);
  return places;
}

const suiteCommand = (name) => ["npx", "-y", "-p", PINNED_PACKAGE, `${name}-mcp`];
const atPath = (config, keys) => keys.reduce((value, key) => value?.[key], config);

/**
 * The edits that add properties at the end of a JSON object, after its comments.
 * jsonc-parser can edit too, but it reformats the neighbours and moves comments.
 */
function appendProperties(text, node, properties, unit) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const indentAt = (offset) => text.slice(text.lastIndexOf("\n", offset - 1) + 1).match(/^[ \t]*/)[0];
  const outer = indentAt(node.offset);
  const close = node.offset + node.length - 1;
  const last = node.children[node.children.length - 1];
  const ownLine = last && /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", last.offset - 1) + 1, last.offset));
  const inner = ownLine ? indentAt(last.offset) : outer + unit;

  const block = Object.entries(properties)
    .map(([key, value]) => `${eol}${inner}${JSON.stringify(key)}: ${JSON.stringify(value, null, unit).replace(/\n/g, eol + inner)}`)
    .join(",");
  const at = text.slice(0, close).trimEnd().length;
  const tail = text.slice(at, close).includes("\n") ? "" : eol + outer;
  if (!last) return [[at, at, block + tail]];

  const end = last.offset + last.length;
  const scanner = jsonc.createScanner(text, true);
  scanner.setPosition(end);
  scanner.scan();
  const comma = text[scanner.getTokenOffset()] === "," ? "" : ",";
  return at === end ? [[at, at, comma + block + tail]] : [[end, end, comma], [at, at, block + tail]];
}

/**
 * Moves the suite servers of an OpenCode config to this version and adds the
 * ones in `missing`. Everything else stays byte for byte.
 */
export function updateOpenCode(raw, missing = [], configPath = "opencode.json") {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = raw.slice(bom.length).trim() === "" ? "{}\n" : raw.slice(bom.length);
  const expected = parseJsonc(text, configPath);
  const tree = jsonc.parseTree(text, [], { allowTrailingComma: true });
  const places = openCodePlaces(expected);
  const parts = [];

  for (const place of places) {
    for (const name of SUITE_SERVERS) {
      const command = atPath(expected, [...place, name])?.command;
      if (!Array.isArray(command)) continue;
      command.forEach((item, i) => {
        const next = pinArgument(item);
        const node = next && jsonc.findNodeAtLocation(tree, [...place, name, "command", i]);
        if (!node) return;
        command[i] = next;
        parts.push([node.offset, node.offset + node.length, JSON.stringify(next)]);
      });
    }
  }
  if (missing.length > 0) {
    const servers = Object.fromEntries(missing.map((name) => [name, { type: "local", command: suiteCommand(name) }]));
    const unit = text.match(/\n([ \t]+)\S/)?.[1] ?? "  ";
    const place = places[places.length - 1];
    const node = jsonc.findNodeAtLocation(tree, place);
    parts.push(...appendProperties(text, node ?? tree, node ? servers : { mcp: servers }, unit));
    if (node) Object.assign(atPath(expected, place), servers);
    else expected.mcp = servers;
  }

  const next = replaceParts(text, parts);
  // A repeated key, for example, would send the edit to a value OpenCode ignores.
  if (!isDeepStrictEqual(parseJsonc(next, configPath), expected)) {
    throw new Error(`Generated config failed verification, aborting write: ${configPath}`);
  }
  return parts.length > 0 ? bom + next : raw;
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
// OpenCode uses this folder on every system, Windows included.
const OPENCODE_GLOBAL_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, ".config"), "opencode");
const OPENCODE_DIR = process.env.OPENCODE_CONFIG_DIR || OPENCODE_GLOBAL_DIR;
// OpenCode 1 reads this file only here, never in OPENCODE_CONFIG_DIR.
const OPENCODE_LEGACY = path.join(OPENCODE_GLOBAL_DIR, "config.json");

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
  },
  {
    name: "OpenCode",
    type: "opencode",
    path: path.join(OPENCODE_DIR, "opencode.json"),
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

/**
 * config.json is an older file that only OpenCode 1 reads. An entry in
 * opencode.json would replace its command, and OpenCode 2 would run it without its
 * environment or its off switch. So a suite server with settings of its own keeps
 * its place: `own` names those. Null when there is nothing to do.
 */
async function readLegacyOpenCode(file) {
  try {
    const raw = await fs.readFile(file, "utf8");
    const next = updateOpenCode(raw, [], file);
    const config = parseJsonc(next.replace(/^\uFEFF/, ""), file);
    const own = SUITE_SERVERS.filter((name) => {
      const entry = config.mcp?.[name];
      return isObject(entry) && !isDeepStrictEqual({ enabled: true, ...entry }, { type: "local", command: suiteCommand(name), enabled: true });
    });
    return { file, raw, next, own };
  } catch { return null; } // Missing or broken: OpenCode 2 does not read it, so it must not stop init.
}

/**
 * OpenCode reads opencode.json and then opencode.jsonc, and merges them.
 * Existing servers are updated where they are; missing ones go to the .jsonc
 * when there is one, because its values win. Returns the file with the new
 * servers and the names of the ones that stay in config.json.
 */
export async function configureOpenCodeClient(configPath, legacyPath = path.join(path.dirname(configPath), "config.json")) {
  const files = [];
  for (const file of [configPath, `${configPath}c`]) {
    try { files.push({ file, raw: await fs.readFile(file, "utf8") }); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  if (files.length === 0) files.push({ file: configPath, raw: "" });

  const legacy = await readLegacyOpenCode(legacyPath);
  const present = new Set();
  for (const { file, raw } of files) {
    const text = raw.replace(/^\uFEFF/, "");
    const config = text.trim() === "" ? {} : parseJsonc(text, file);
    for (const place of openCodePlaces(config)) {
      for (const name of SUITE_SERVERS) if (isObject(atPath(config, [...place, name]))) present.add(name);
    }
  }
  const own = (legacy?.own ?? []).filter((name) => !present.has(name));
  const missing = SUITE_SERVERS.filter((name) => !present.has(name) && !own.includes(name));
  const target = files[files.length - 1];
  // Work out every file before writing one, so that an error leaves both as they were.
  for (const entry of files) entry.next = updateOpenCode(entry.raw, entry === target ? missing : [], entry.file);
  if (legacy) files.push(legacy);

  for (const { file, raw, next } of files) {
    if (next === raw) continue;
    await backupFile(file);
    const mode = await fs.stat(file).then((st) => st.mode & 0o777, () => 0o600);
    await writeFileAtomic(file, next, mode);
  }
  return { path: target.file, own };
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
      } else if (c.type === "opencode") {
        const { path: written, own } = dryRun ? { path: c.path, own: [] } : await configureOpenCodeClient(c.path, OPENCODE_LEGACY);
        const note = own.length > 0
          ? `${own.join(", ")}: your own settings in ${OPENCODE_LEGACY} are kept. OpenCode 2 does not read that file; to use the server there, move the entry to ${written}.`
          : undefined;
        results.push({ name: c.name, path: written, status: dryRun ? "PREVIEW" : "CONFIGURED 🟢", note });
      }
    } catch (e) {
      results.push({ name: c.name, path: c.path, status: "ERROR", error: e.message });
    }
  }

  return { detectedCount: clients.length, results };
}
