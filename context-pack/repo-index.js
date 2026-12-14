/**
 * Anti-re-read repo index for context-pack.
 *
 * Problem (Threads @atnan_79, 2026-12-14): coding agents re-explore the
 * whole project on every prompt, even with a code-graph MCP installed,
 * because nothing enforces graph-first reading and nothing persists
 * between prompts. This module is the enforcement + persistence layer:
 *
 *  - Incremental, commit-aware index: unchanged files are never
 *    re-parsed (mtime+size fast path, sha256 confirms real changes).
 *    HEAD/branch/dirty state are recorded so an agent can trust the
 *    index instead of re-checking git for ~a minute each prompt.
 *  - Graph-first brief: a compact per-task memory (relevant files,
 *    symbols, dependency edges, recorded decisions) injected instead
 *    of re-reading the repo or a full PRD.
 *  - Enforcement: an idempotent AGENTS.md marker block telling agents
 *    to query the brief first and log why when they must read a file.
 *  - Honest benchmark: files / estimated tokens (chars/4, labelled)
 *    / measured seconds, cold re-read vs warm brief.
 *
 * Index lives in <root>/.dev-mcp/index.json (gitignore it).
 * Zero dependencies, zero telemetry, local only.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFileSync } from "child_process";

export const INDEX_DIR = ".dev-mcp";
export const INDEX_FILE = "index.json";
export const ENFORCE_START = "<!-- dev-mcp-suite:graph-first:start -->";
export const ENFORCE_END = "<!-- dev-mcp-suite:graph-first:end -->";

const IGNORE = new Set([
  "node_modules", ".git", ".next", "dist", "build", "target", ".venv",
  "venv", "__pycache__", ".cache", ".turbo", "coverage", ".DS_Store",
  "vendor", ".idea", ".gradle", "out", ".parcel-cache", ".pytest_cache",
  INDEX_DIR,
]);
const CODE_EXT = new Set([
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".go", ".rs",
  ".java", ".rb", ".php", ".c", ".cpp", ".h", ".sh", ".vue", ".svelte",
]);
const MAX_FILE_BYTES = 1_500_000;
const DECISION_FILES = ["AGENTS.md", "PRD.md", ".dev-mcp/decisions.md", "CLAUDE.md"];

export function estimateTokens(chars) {
  return Math.ceil(chars / 4);
}

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

export function gitState(root) {
  const headBranch = git(root, ["rev-parse", "HEAD", "--abbrev-ref", "HEAD"]);
  if (!headBranch) return { head: null, branch: null, dirty: [] };
  const [head, branch] = headBranch.split("\n");
  const status = git(root, ["status", "--porcelain"]) || "";
  const dirty = status.split("\n").filter(Boolean).map((l) => l.slice(3).trim()).filter(Boolean);
  return { head, branch, dirty };
}

function walk(root, rel = "", out = [], depth = 0) {
  if (depth > 10) return out;
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (IGNORE.has(e.name)) continue;
    if (e.isDirectory() && e.name.startsWith(".") && e.name !== ".github") continue;
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, child, out, depth + 1);
    else if (e.isFile()) out.push(child);
  }
  return out;
}

export function isCodeFile(rel) {
  if (rel.endsWith(".blade.php")) return true;
  return CODE_EXT.has(path.extname(rel).toLowerCase());
}

const SYMBOL_PATTERNS = [
  /^\s*export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/,
  /^\s*export\s+(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=/,
  /^\s*export\s+(?:abstract\s+)?(?:class|interface|type|enum)\s+([A-Za-z0-9_$]+)/,
  /^\s*(?:async\s+)?function\s+([A-Za-z0-9_$]+)/,
  /^\s*(?:abstract\s+|final\s+)?class\s+([A-Za-z0-9_$]+)/,
  /^\s*def\s+([A-Za-z0-9_]+)/,
  /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)/,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)/,
  /^\s*(?:public|private|protected)\s+(?:static\s+)?function\s+([A-Za-z0-9_]+)/,
];

export function parseFile(content) {
  const symbols = [];
  const imports = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const re of SYMBOL_PATTERNS) {
      const m = line.match(re);
      if (m) {
        if (symbols.length < 80) symbols.push({ name: m[1], line: i + 1 });
        break;
      }
    }
    let m;
    if ((m = line.match(/(?:import|export)\s+[^"']*from\s+["']([^"']+)["']/))) imports.push(m[1]);
    else if ((m = line.match(/require\(\s*["']([^"']+)["']\s*\)/))) imports.push(m[1]);
    else if ((m = line.match(/^\s*use\s+([A-Za-z0-9_\\]+)\s*;/))) imports.push(m[1]);
    else if ((m = line.match(/^\s*(?:from|import)\s+([A-Za-z0-9_.]+)/)) && !line.includes("from \"") && !line.includes("from '")) imports.push(m[1]);
  }
  return { symbols, imports: [...new Set(imports)].slice(0, 60), lines: lines.length };
}

function resolveEdges(files) {
  const byNoExt = new Map();
  for (const rel of Object.keys(files)) {
    byNoExt.set(rel.replace(/\.[^/.]+$/, ""), rel);
    byNoExt.set(rel, rel);
  }
  for (const [rel, entry] of Object.entries(files)) {
    const edges = [];
    for (const spec of entry.imports) {
      if (spec.startsWith(".")) {
        const base = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
        const hit = byNoExt.get(base) || byNoExt.get(`${base}/index`);
        if (hit && hit !== rel) edges.push(hit);
      } else if (spec.includes("\\")) {
        // PHP namespace use: match by class basename.
        const base = spec.split("\\").pop();
        const hit = Object.keys(files).find((f) => path.posix.basename(f).replace(/\.[^/.]+$/, "") === base);
        if (hit && hit !== rel) edges.push(hit);
      }
    }
    entry.edges = [...new Set(edges)];
  }
}

export function loadIndex(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, INDEX_DIR, INDEX_FILE), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Build or incrementally update the index. Only changed files are read
 * and re-parsed; unchanged files keep their previous entry untouched.
 */
export function buildIndex(root, { write = true } = {}) {
  const started = performance.now();
  const prev = loadIndex(root);
  const prevFiles = prev?.files || {};
  const rels = walk(root).filter(isCodeFile);
  const files = {};
  let parsed = 0;
  let reused = 0;
  let totalBytes = 0;

  for (const rel of rels) {
    const abs = path.join(root, rel);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue;
    }
    if (stat.size > MAX_FILE_BYTES) continue;
    totalBytes += stat.size;
    const old = prevFiles[rel];
    if (old && old.size === stat.size && old.mtimeMs === stat.mtimeMs) {
      files[rel] = old;
      reused++;
      continue;
    }
    const content = fs.readFileSync(abs, "utf8");
    const hash = crypto.createHash("sha256").update(content).digest("hex");
    if (old && old.hash === hash) {
      files[rel] = { ...old, mtimeMs: stat.mtimeMs };
      reused++;
      continue;
    }
    const { symbols, imports, lines } = parseFile(content);
    files[rel] = { size: stat.size, mtimeMs: stat.mtimeMs, hash, lines, symbols, imports, edges: [] };
    parsed++;
  }

  resolveEdges(files);
  const removed = Object.keys(prevFiles).filter((rel) => !(rel in files)).length;
  const index = {
    version: 1,
    generatedAt: new Date().toISOString(),
    git: gitState(root),
    files,
  };
  if (write) {
    fs.mkdirSync(path.join(root, INDEX_DIR), { recursive: true });
    fs.writeFileSync(path.join(root, INDEX_DIR, INDEX_FILE), JSON.stringify(index));
  }
  return {
    index,
    stats: {
      totalFiles: Object.keys(files).length,
      parsed,
      reused,
      removed,
      totalBytes,
      ms: Math.round(performance.now() - started),
      head: index.git.head,
      branch: index.git.branch,
      dirty: index.git.dirty.length,
    },
  };
}

function readDecisions(root, maxChars = 1200) {
  const chunks = [];
  for (const rel of DECISION_FILES) {
    try {
      const txt = fs.readFileSync(path.join(root, rel), "utf8");
      // Headings + first lines only: decisions, not the whole PRD again.
      const picked = txt.split("\n").filter((l) => /^#{1,3}\s/.test(l) || /^[-*]\s/.test(l)).slice(0, 24);
      if (picked.length) chunks.push(`### ${rel}\n${picked.join("\n")}`);
    } catch { /* absent is fine */ }
  }
  return chunks.join("\n").slice(0, maxChars);
}

/**
 * Compact per-task brief from the index. This is the thing an agent
 * reads INSTEAD of re-exploring the repo.
 */
export function brief(root, task = "", { limit = 12 } = {}) {
  const { index, stats } = buildIndex(root);
  const terms = String(task).toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
  const scored = Object.entries(index.files).map(([rel, e]) => {
    const hay = `${rel} ${e.symbols.map((s) => s.name).join(" ")}`.toLowerCase();
    let score = terms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
    if (index.git.dirty.includes(rel)) score += 2;
    return { rel, e, score };
  }).sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel));

  const picked = (terms.length ? scored.filter((s) => s.score > 0) : scored).slice(0, limit);
  const lines = [
    `# Graph-first brief: ${path.basename(root)}`,
    `HEAD ${index.git.head ? index.git.head.slice(0, 8) : "no-git"} (${index.git.branch || "-"}) | indexed ${stats.totalFiles} files | re-parsed ${stats.parsed}, reused ${stats.reused} | dirty ${stats.dirty}`,
    task ? `Task: ${task}` : "Task: (none given, showing dirty/top files)",
    "",
    "## Relevant files (read these only if the brief is not enough, and log why)",
  ];
  for (const { rel, e } of picked) {
    const syms = e.symbols.slice(0, 8).map((s) => `${s.name}@${s.line}`).join(", ");
    lines.push(`- ${rel} (${e.lines} lines)${syms ? ` — ${syms}` : ""}${e.edges.length ? ` -> ${e.edges.slice(0, 5).join(", ")}` : ""}`);
  }
  if (!picked.length) lines.push("- (no indexed file matched; widen the task terms before reading files)");
  const decisions = readDecisions(root);
  if (decisions) lines.push("", "## Recorded decisions (headings/bullets only)", decisions);
  const text = lines.join("\n");
  return { text, stats, chars: text.length, estTokens: estimateTokens(text.length) };
}

export function enforcementBlock() {
  return [
    ENFORCE_START,
    "## Graph-first reading (dev-mcp-suite)",
    "",
    "Before exploring this repo, call `pack_brief` (context-pack MCP)",
    "with the task description. The index is incremental and",
    "commit-aware: unchanged files are not re-parsed, and HEAD/branch/",
    "dirty state in the brief replaces manual git re-checks.",
    "",
    "Rules:",
    "1. Do not re-read the whole project each prompt. Start from the brief.",
    "2. Read a full file only when the brief lacks the needed detail,",
    "   and state the reason in one line before reading it.",
    "3. After changing files, the next `pack_brief` re-parses only the",
    "   changed ones; never rebuild context from scratch.",
    "4. Record durable decisions in `.dev-mcp/decisions.md` (headings/",
    "   bullets) so the next session inherits them via the brief.",
    ENFORCE_END,
  ].join("\n");
}

/** Idempotently install/refresh the graph-first block in AGENTS.md. */
export function enforce(root, { write = true } = {}) {
  const file = path.join(root, "AGENTS.md");
  let current = "";
  try {
    current = fs.readFileSync(file, "utf8");
  } catch { /* create below */ }
  const block = enforcementBlock();
  let next;
  let action;
  if (current.includes(ENFORCE_START) && current.includes(ENFORCE_END)) {
    next = current.replace(new RegExp(`${ENFORCE_START}[\\s\\S]*?${ENFORCE_END}`), block);
    action = next === current ? "already-current" : "updated";
  } else {
    next = current ? `${current.replace(/\s*$/, "")}\n\n${block}\n` : `${block}\n`;
    action = current ? "appended" : "created";
  }
  if (write && action !== "already-current") fs.writeFileSync(file, next);
  return { action, file, block };
}

/**
 * Honest before/after: cold re-read of every indexed code file vs a
 * warm graph-first brief. Tokens are chars/4 estimates, seconds are
 * measured. Cold seconds = measured read+parse of all files once.
 */
export function benchmark(root, task = "") {
  const coldStart = performance.now();
  const rels = walk(root).filter(isCodeFile);
  let coldChars = 0;
  let coldFiles = 0;
  for (const rel of rels) {
    try {
      const stat = fs.statSync(path.join(root, rel));
      if (stat.size > MAX_FILE_BYTES) continue;
      coldChars += fs.readFileSync(path.join(root, rel), "utf8").length;
      coldFiles++;
    } catch { /* skip */ }
  }
  const coldMs = performance.now() - coldStart;

  buildIndex(root); // ensure warm index exists (first build is the investment)
  const warmStart = performance.now();
  const b = brief(root, task);
  const warmMs = performance.now() - warmStart;

  const coldTokens = estimateTokens(coldChars);
  return {
    cold: { files: coldFiles, chars: coldChars, estTokens: coldTokens, ms: Math.round(coldMs) },
    warm: { files: b.stats.parsed, chars: b.chars, estTokens: b.estTokens, ms: Math.round(warmMs), reused: b.stats.reused },
    saved: {
      files: coldFiles - b.stats.parsed,
      estTokens: coldTokens - b.estTokens,
      estTokenPct: coldTokens ? Math.round((1 - b.estTokens / coldTokens) * 100) : 0,
      ms: Math.round(coldMs - warmMs),
    },
    note: "Tokens are chars/4 estimates; seconds are measured locally. Cold = reading every indexed code file; warm = incremental index + brief.",
  };
}
