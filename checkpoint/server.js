#!/usr/bin/env node

/**
 * Checkpoint MCP Server for Codex
 *
 * Local, git-independent file snapshots so a solo dev / vibecoder can
 * experiment freely and roll back instantly. Snapshots are stored outside
 * the project (default ~/.codex/memories/checkpoints/<project-slug>/).
 *
 * Tools: checkpoint_create, checkpoint_list, checkpoint_restore,
 *        checkpoint_diff, checkpoint_delete
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import fs from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";
import { execFileSync } from "child_process";

const ROOT =
  process.env.CHECKPOINT_DIR ||
  path.join(os.homedir(), ".ai-shared-memory", "checkpoints");

const DEFAULT_IGNORE = new Set([
  "node_modules", ".git", ".next", "dist", "build", "target", ".venv",
  "venv", "__pycache__", ".cache", ".turbo", "coverage", ".DS_Store",
  ".codex", "vendor", ".idea", ".gradle",
  ".aws", ".ssh", ".gnupg", ".npmrc", ".netrc",
]);
const ID_RE = /^\d{4}-\d{2}-\d{2}T\d{4}-[0-9a-f]{4}$/;
const HASH_RE = /^[0-9a-f]{40}$/;

function isSensitive(name) {
  const n = name.toLowerCase();
  return n.startsWith(".env") || /\.(pem|key|p12|pfx|keystore)$/.test(n) ||
    n.startsWith("id_rsa") || n.startsWith("id_ed25519") ||
    n.includes("credential") || n.includes("secret") || n === ".npmrc" || n === ".netrc";
}

async function realpathResolvingMissing(target) {
  const missing = [];
  let current = path.resolve(target);
  while (true) {
    try {
      const real = await fs.realpath(current);
      return missing.reduce((acc, part) => path.join(acc, part), real);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

async function assertAllowedDir(dir) {
  const resolved = path.resolve(dir || process.cwd());
  const canonical = await realpathResolvingMissing(resolved);
  const allowed = (process.env.CHECKPOINT_ALLOWED_DIRS || "")
    .split(path.delimiter).filter(Boolean).map((d) => path.resolve(d));
  const roots = allowed.length ? allowed : [os.homedir(), os.tmpdir(), process.cwd()];
  const canonicalRoots = [];
  for (const root of roots) canonicalRoots.push(await realpathResolvingMissing(root));
  const ok = canonicalRoots.some((r) => canonical === r || canonical.startsWith(r + path.sep));
  if (!ok || canonical === path.parse(canonical).root) {
    throw new Error(`Directory not allowed for checkpoint: ${resolved} (set CHECKPOINT_ALLOWED_DIRS)`);
  }
  return canonical;
}

function joinUnder(root, rel) {
  if (typeof rel !== "string" || !rel || path.isAbsolute(rel)) throw new Error(`Invalid path: ${rel}`);
  const dest = path.resolve(root, rel);
  if (dest !== root && !dest.startsWith(root + path.sep)) throw new Error(`Path escapes root: ${rel}`);
  return dest;
}

function validateId(id) {
  if (!ID_RE.test(String(id || ""))) throw new Error(`Checkpoint ${id} not found (invalid id)`);
  return id;
}

async function assertNoSymlinkComponents(root, dest, rel) {
  const rootReal = await realpathResolvingMissing(root);
  const relative = path.relative(root, dest);
  let current = rootReal;
  for (const part of relative.split(path.sep)) {
    if (!part) continue;
    current = path.join(current, part);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`Refusing to restore through symlinked path: ${rel}`);
  }
}

// Minimal .gitignore matcher: comments, dir/, *.ext, name, /anchored, **.
async function loadGitignore(root) {
  let raw = "";
  try { raw = await fs.readFile(path.join(root, ".gitignore"), "utf8"); } catch { return []; }
  const matchers = [];
  for (let line of raw.split("\n")) {
    line = line.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const dirOnly = line.endsWith("/");
    const anchored = line.startsWith("/");
    const pat = line.replace(/^\//, "").replace(/\/$/, "");
    if (!pat) continue;
    const rx = new RegExp("^" + pat.split("**").map((part) =>
      part.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")
    ).join(".*") + "$");
    matchers.push({ rx, dirOnly, anchored, pat });
  }
  return matchers;
}
function isGitignored(matchers, rel, isDir) {
  const posix = rel.split(path.sep).join("/");
  const base = path.basename(rel);
  for (const m of matchers) {
    if (m.dirOnly && !isDir && !posix.includes(m.pat + "/")) continue;
    if (m.rx.test(posix) || (!m.anchored && m.rx.test(base))) return true;
  }
  return false;
}
const MAX_FILE_BYTES = 2_000_000;
const MAX_FILES = 4000;

function slug(dir) {
  const resolved = path.resolve(dir || process.cwd());
  const base = path.basename(resolved) || "root";
  const hash = crypto.createHash("sha1").update(resolved).digest("hex").slice(0, 8);
  return `${base.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 40)}-${hash}`;
}

function nowIso() { return new Date().toISOString(); }
function cpId() {
  return new Date().toISOString().replace(/[:.]/g, "").slice(0, 15) + "-" + crypto.randomBytes(2).toString("hex");
}

async function walk(base, rel = "", out = [], matchers = null) {
  if (matchers === null) matchers = await loadGitignore(base);
  const abs = rel ? joinUnder(base, rel) : base;
  let entries;
  try { entries = await fs.readdir(abs, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (DEFAULT_IGNORE.has(e.name) || isSensitive(e.name)) continue;
    const childRel = path.join(rel, e.name);
    if (isGitignored(matchers, childRel, e.isDirectory())) continue;
    if (e.isDirectory()) {
      await walk(base, childRel, out, matchers);
    } else if (e.isFile()) {
      if (out.length >= MAX_FILES) break;
      out.push(childRel);
    }
  }
  return out;
}

function hashContent(buf) {
  return crypto.createHash("sha1").update(buf).digest("hex");
}

class CheckpointServer {
  constructor() {
    this.server = new Server(
      { name: "checkpoint", version: "1.0.0" },
      { capabilities: { tools: {} } }
    );
    this.setup();
  }

  async paths(dir) {
    const root = await assertAllowedDir(dir);
    const s = slug(root);
    const projectDir = joinUnder(path.resolve(ROOT), s);
    return {
      slug: s,
      root,
      projectDir,
      manifest: path.join(projectDir, "manifest.json"),
      snaps: path.join(projectDir, "snapshots"),
    };
  }

  async loadManifest(p) {
    try { return JSON.parse(await fs.readFile(p.manifest, "utf8")); }
    catch { return { project: p.slug, root: p.root, checkpoints: {} }; }
  }
  async saveManifest(p, m) {
    await fs.mkdir(p.projectDir, { recursive: true, mode: 0o700 });
    await fs.chmod(p.projectDir, 0o700).catch(() => {});
    await fs.writeFile(p.manifest, JSON.stringify(m, null, 2), { mode: 0o600 });
  }

  setup() {
    this.server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [
        {
          name: "checkpoint_create",
          description: "Snapshot all text files in a project directory (git-independent). Use before risky/experimental changes so you can roll back.",
          inputSchema: {
            type: "object",
            properties: {
              dir: { type: "string", description: "Project directory (defaults to CWD)" },
              label: { type: "string", description: "Short label for this checkpoint" },
            },
          },
        },
        {
          name: "checkpoint_list",
          description: "List checkpoints for a project (newest first).",
          inputSchema: {
            type: "object",
            properties: { dir: { type: "string", description: "Project directory (defaults to CWD)" } },
          },
        },
        {
          name: "checkpoint_restore",
          description: "Restore project files to a checkpoint. By default only restores changed/deleted files; pass clean=true to also remove files added since the checkpoint.",
          inputSchema: {
            type: "object",
            properties: {
              id: { type: "string", description: "Checkpoint id" },
              dir: { type: "string", description: "Project directory (defaults to CWD)" },
              clean: { type: "boolean", description: "Delete files created after the checkpoint", default: false },
            },
            required: ["id"],
          },
        },
        {
          name: "checkpoint_diff",
          description: "Summarize what changed between a checkpoint and current files. Pass detailed=true to get actual unified diffs of modified files.",
          inputSchema: {
            type: "object",
            properties: {
              id: { type: "string", description: "Checkpoint id" },
              dir: { type: "string", description: "Project directory (defaults to CWD)" },
              detailed: { type: "boolean", description: "If true, returns unified diff content of modified files." }
            },
            required: ["id"],
          },
        },
        {
          name: "checkpoint_delete",
          description: "Delete a checkpoint by id.",
          inputSchema: {
            type: "object",
            properties: {
              id: { type: "string", description: "Checkpoint id" },
              dir: { type: "string", description: "Project directory (defaults to CWD)" },
            },
            required: ["id"],
          },
        },
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const { name, arguments: args } = req.params;
      try {
        switch (name) {
          case "checkpoint_create": return await this.create(args || {});
          case "checkpoint_list": return await this.list(args || {});
          case "checkpoint_restore": return await this.restore(args || {});
          case "checkpoint_diff": return await this.diff(args || {});
          case "checkpoint_delete": return await this.del(args || {});
          default: throw new Error(`Unknown tool: ${name}`);
        }
      } catch (e) {
        return { content: [{ type: "text", text: `Error: ${e.message}` }], isError: true };
      }
    });
  }

  async create({ dir, label }) {
    const p = await this.paths(dir);
    const files = await walk(p.root);
    const id = cpId();
    const snapDir = joinUnder(p.snaps, id);
    await fs.mkdir(snapDir, { recursive: true, mode: 0o700 });
    await fs.chmod(p.projectDir, 0o700).catch(() => {});

    const records = {};
    let skipped = 0, stored = 0;
    for (const rel of files) {
      const abs = joinUnder(p.root, rel);
      let stat;
      try { stat = await fs.stat(abs); } catch { continue; }
      if (stat.size > MAX_FILE_BYTES) { skipped++; continue; }
      const buf = await fs.readFile(abs);
      if (buf.includes(0)) { skipped++; continue; } // skip binary
      const h = hashContent(buf);
      const dest = joinUnder(snapDir, h);
      await fs.writeFile(dest, buf, { mode: 0o600 }).catch(() => {});
      records[rel] = { hash: h, size: stat.size, mode: stat.mode & 0o777 };
      stored++;
    }

    const manifest = await this.loadManifest(p);
    manifest.checkpoints[id] = { id, label: label || "", created: nowIso(), files: records, stored, skipped };
    await this.saveManifest(p, manifest);
    return { content: [{ type: "text", text: `Checkpoint ${id} created for ${p.slug}\nLabel: ${label || "(none)"}\nFiles stored: ${stored}${skipped ? `, skipped(binary/large): ${skipped}` : ""}` }] };
  }

  async list({ dir }) {
    const p = await this.paths(dir);
    const m = await this.loadManifest(p);
    const cps = Object.values(m.checkpoints || {}).sort((a, b) => (a.created < b.created ? 1 : -1));
    if (!cps.length) return { content: [{ type: "text", text: `No checkpoints for ${p.slug} yet.` }] };
    const lines = cps.map((c) => `- ${c.id}  ${c.label ? `"${c.label}" ` : ""}(${c.stored} files) — ${c.created}`);
    return { content: [{ type: "text", text: `Checkpoints in ${p.slug} (${cps.length}):\n${lines.join("\n")}` }] };
  }

  async computeDiff(p, cp) {
    const current = await walk(p.root);
    const currentSet = new Set(current);
    const added = [], modified = [], deleted = [];
    for (const rel of current) {
      if (!cp.files[rel]) { added.push(rel); continue; }
      const abs = joinUnder(p.root, rel);
      try {
        const buf = await fs.readFile(abs);
        if (hashContent(buf) !== cp.files[rel].hash) modified.push(rel);
      } catch { /* ignore */ }
    }
    for (const rel of Object.keys(cp.files)) {
      if (!currentSet.has(rel)) deleted.push(rel);
    }
    return { added, modified, deleted };
  }

  async diff({ id, dir, detailed = false }) {
    validateId(id);
    const p = await this.paths(dir);
    const m = await this.loadManifest(p);
    const cp = m.checkpoints?.[id];
    if (!cp) throw new Error(`Checkpoint ${id} not found in ${p.slug}`);
    const d = await this.computeDiff(p, cp);
    
    let text = `Diff vs ${id} (${cp.created}) in ${p.slug}:\n`;
    const fmt = (arr) => arr.length ? arr.slice(0, 100).map((x) => `  ${x}`).join("\n") : "  (none)";
    
    text += `Added (${d.added.length}):\n${fmt(d.added)}\n`;
    text += `Deleted (${d.deleted.length}):\n${fmt(d.deleted)}\n`;
    text += `Modified (${d.modified.length}):\n`;
    
    if (!detailed) {
       text += fmt(d.modified) + "\n\n(Pass detailed=true for unified diff)";
    } else {
       const snapDir = joinUnder(p.snaps, id);
       for (let i = 0; i < Math.min(d.modified.length, 20); i++) {
          const rel = d.modified[i];
          if (!HASH_RE.test(cp.files[rel].hash || "")) continue;
          const oldPath = joinUnder(snapDir, cp.files[rel].hash);
          const newPath = joinUnder(p.root, rel);
          try {
             let diffOut = "";
             try { diffOut = execFileSync("diff", ["-u", oldPath, newPath], { encoding: "utf8" }); }
             catch (e) { diffOut = e.stdout ? e.stdout.toString() : ""; if (!diffOut) throw e; }
             // Remove the absolute paths from diff header to keep it clean
             const cleanDiff = diffOut.split("\n").map(l => l.replace(oldPath, `[CHECKPOINT]/${rel}`).replace(newPath, `[CURRENT]/${rel}`)).join("\n");
             text += `\n--- ${rel} ---\n${cleanDiff}`;
          } catch (e) {
             text += `\n--- ${rel} ---\n(Binary or failed diff)\n`;
          }
       }
       if (d.modified.length > 20) text += `\n... and ${d.modified.length - 20} more files.`;
    }
    
    return { content: [{ type: "text", text }] };
  }

  async restore({ id, dir, clean = false }) {
    validateId(id);
    const p = await this.paths(dir);
    const m = await this.loadManifest(p);
    const cp = m.checkpoints?.[id];
    if (!cp) throw new Error(`Checkpoint ${id} not found in ${p.slug}`);
    const snapDir = joinUnder(p.snaps, id);
    let restored = 0, removed = 0;
    const restorable = Object.entries(cp.files)
      .filter(([rel, rec]) => HASH_RE.test(rec.hash || "") && !isSensitive(path.basename(rel)));
    for (const [rel] of restorable) {
      await assertNoSymlinkComponents(p.root, joinUnder(p.root, rel), rel);
    }
    const writeEntries = async (entries) => {
      let written = 0;
      const failed = [];
      for (const [rel, rec] of entries) {
        const src = joinUnder(snapDir, rec.hash);
        const dest = joinUnder(p.root, rel);
        try {
          await assertNoSymlinkComponents(p.root, dest, rel);
          const buf = await fs.readFile(src);
          await fs.mkdir(path.dirname(dest), { recursive: true });
          await fs.writeFile(dest, buf, { mode: Number.isInteger(rec.mode) ? rec.mode & 0o777 : 0o600 });
          written++;
        } catch {
          failed.push([rel, rec]);
        }
      }
      return { written, failed };
    };
    const firstPass = await writeEntries(restorable);
    restored += firstPass.written;
    if (clean) {
      const d = await this.computeDiff(p, cp);
      for (const rel of d.added) {
        const dest = joinUnder(p.root, rel);
        try {
          await assertNoSymlinkComponents(p.root, dest, rel);
          await fs.unlink(dest);
          removed++;
        } catch { /* skip unsafe or missing */ }
      }
      if (firstPass.failed.length) {
        const retry = await writeEntries(firstPass.failed);
        restored += retry.written;
      }
    }
    return { content: [{ type: "text", text: `Restored ${restored} files from ${id}${clean ? `, removed ${removed} newer files` : ""} in ${p.slug}` }] };
  }

  async del({ id, dir }) {
    validateId(id);
    const p = await this.paths(dir);
    const m = await this.loadManifest(p);
    if (!m.checkpoints?.[id]) throw new Error(`Checkpoint ${id} not found in ${p.slug}`);
    await fs.rm(joinUnder(p.snaps, id), { recursive: true, force: true }).catch(() => {});
    delete m.checkpoints[id];
    await this.saveManifest(p, m);
    return { content: [{ type: "text", text: `Deleted checkpoint ${id} from ${p.slug}` }] };
  }

  async run() {
    const t = new StdioServerTransport();
    await this.server.connect(t);
    console.error(`Checkpoint MCP server running on stdio (store: ${ROOT})`);
  }
}

new CheckpointServer().run().catch(console.error);
