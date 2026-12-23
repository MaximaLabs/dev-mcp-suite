import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const binPath = path.resolve("bin/init.mjs");
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "dms-init-skill-"));

try {
  // 1. --help mentions --install-skill
  const help = spawnSync(process.execPath, [binPath, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--install-skill/);

  // 2. --install-skill creates SKILL.md idempotently in target dir
  const targetDir = path.join(tmpHome, ".agents", "skills", "dev-mcp-suite");
  const env = { ...process.env, HOME: tmpHome, DEV_MCP_NO_UPDATE_CHECK: "1" };

  const run1 = spawnSync(process.execPath, [binPath, "--install-skill", "--skill-dir", targetDir], {
    encoding: "utf8",
    env,
  });
  assert.equal(run1.status, 0, run1.stderr);
  const skillFile = path.join(targetDir, "SKILL.md");
  assert.ok(fs.existsSync(skillFile), "SKILL.md should be created");
  const content = fs.readFileSync(skillFile, "utf8");
  assert.match(content, /name:\s*dev-mcp-suite/);

  // 3. Re-run without --force preserves existing file (idempotent)
  fs.writeFileSync(skillFile, content + "\n<!-- local note -->\n", "utf8");
  const run2 = spawnSync(process.execPath, [binPath, "--install-skill", "--skill-dir", targetDir], {
    encoding: "utf8",
    env,
  });
  assert.equal(run2.status, 0, run2.stderr);
  assert.match(fs.readFileSync(skillFile, "utf8"), /<!-- local note -->/);
  assert.match(run2.stdout, /skipped/i);

  console.log("PASS: tests/init-skill.test.mjs");
} finally {
  fs.rmSync(tmpHome, { recursive: true, force: true });
}
