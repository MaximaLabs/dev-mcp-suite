import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const cwd = mkdtempSync(join(tmpdir(), "mcp-smoke-"));

// Exercise npm's installed commands outside the source tree. A metadata
// request must complete without starting a server, even with an invalid port.
function run(name, flag) {
  return execFileSync(join(cwd, "node_modules", ".bin", name), [flag], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_NETWORK: "1", PORT: "invalid" },
    timeout: 10000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

try {
  const [tarball] = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", cwd], {
    encoding: "utf8",
  }));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true }));
  execFileSync("npm", ["install", "./" + tarball.filename, "--no-audit", "--no-fund"], { cwd, stdio: "inherit" });

  for (const [name, entry] of Object.entries(pkg.bin)) {
    const expected = entry === pkg.bin.init ? `${pkg.name} ${pkg.version}` : pkg.version;
    assert.equal(run(name, "--version"), expected, `${name} version`);
    assert.match(run(name, "--help"), /Usage:/i, `${name} help`);
    console.log(`${name} --version and --help OK`);
  }
  run("dev-mcp-suite", "--dry-run");
  console.log("Installer dry run OK");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
