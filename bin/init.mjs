#!/usr/bin/env node
import fs from "fs";
import https from "https";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { runInitWizard } from "../lib/init-wizard.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

function pkgVersion() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8");
    return JSON.parse(raw).version || "unknown";
  } catch { return "unknown"; }
}

function argValue(flag) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : null;
}

function installSkill({ dryRun = false, force = false, skillDir = null } = {}) {
  const src = path.join(__dirname, "..", "skills", "dev-mcp-suite", "SKILL.md");
  const destDir = skillDir || path.join(os.homedir(), ".agents", "skills", "dev-mcp-suite");
  const dest = path.join(destDir, "SKILL.md");
  if (!fs.existsSync(src)) {
    return { status: "missing", path: dest };
  }
  if (fs.existsSync(dest) && !force) {
    return { status: "skipped", path: dest };
  }
  if (dryRun) {
    return { status: "dry-run", path: dest };
  }
  fs.mkdirSync(destDir, { recursive: true });
  fs.copyFileSync(src, dest);
  return { status: "installed", path: dest };
}

function checkNpmUpdate(currentVersion) {
  if (process.env.DEV_MCP_NO_UPDATE_CHECK === "1" || currentVersion === "unknown") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const req = https.get(
      "https://registry.npmjs.org/@maximalabs/dev-mcp-suite/latest",
      { timeout: 2000 },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        let data = "";
        res.on("data", (chunk) => { data += chunk; });
        res.on("end", () => {
          try {
            const latest = JSON.parse(data).version;
            resolve(latest && latest !== currentVersion ? latest : null);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on("timeout", () => { req.destroy(); resolve(null); });
    req.on("error", () => resolve(null));
  });
}

// --version/--help must exit before the wizard runs: bare flags like
// `dev-mcp-suite --version` used to write MCP entries into every detected
// client config as a side effect.
if (args.includes("--version") || args.includes("-v")) {
  console.log(`@maximalabs/dev-mcp-suite ${pkgVersion()}`);
  process.exit(0);
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(`dev-mcp-suite ${pkgVersion()} — auto-config installer wizard

Usage:
  dev-mcp-suite                  Detect supported MCP clients and write server entries
  dev-mcp-suite --install-skill  Install skills/dev-mcp-suite/SKILL.md (idempotent)
  dev-mcp-suite --skill-dir DIR  Custom target directory for --install-skill
  dev-mcp-suite --force          Overwrite existing SKILL.md when used with --install-skill
  dev-mcp-suite --dry-run        Show what would change without writing
  dev-mcp-suite --version        Print version
  dev-mcp-suite --help           This help

The wizard installs: project-memory, devjournal, checkpoint, context-pack.`);
  process.exit(0);
}

async function main() {
  const version = pkgVersion();
  const dryRun = args.includes("--dry-run");
  const force = args.includes("--force");
  const skillOnly = args.includes("--install-skill");

  if (skillOnly) {
    const res = installSkill({ dryRun, force, skillDir: argValue("--skill-dir") });
    console.log(`[${res.status}] Skill dev-mcp-suite -> ${res.path}`);
    const latest = await checkNpmUpdate(version);
    if (latest) {
      console.log(`Update available: @maximalabs/dev-mcp-suite ${latest} (current: ${version})`);
    }
    return;
  }

  console.log("🛠️ Dev MCP Suite — Auto-Config Installer Wizard");
  console.log("==================================================");

  const { detectedCount, results } = await runInitWizard({ dryRun });

  if (!detectedCount) {
    console.log("ℹ️ No supported AI client directories detected (~/.codex, ~/.claude, ~/.cursor, etc.).");
    console.log("See README.md for manual configuration instructions.");
  } else {
    for (const r of results) {
      console.log(`✅ [${r.status}] Configured ${r.name} -> ${r.path}`);
    }
    console.log("\n🚀 All detected AI tools have been successfully configured with @maximalabs/dev-mcp-suite!");
    console.log("Restart your AI coding client to start using the 4 MCP servers.");
  }

  const latest = await checkNpmUpdate(version);
  if (latest) {
    console.log(`\nUpdate available: @maximalabs/dev-mcp-suite ${latest} (current: ${version})`);
  }
}

main().catch(console.error);
