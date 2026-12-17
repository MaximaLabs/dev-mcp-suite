// Verify the native aggregate against the existing detailed Node report.
// Use only synthetic storage. No home directory or remote services are needed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as stats from "../../lib/stats.js";
import { benchmark } from "./benchmark.mjs";

const binary = fileURLToPath(new URL("./target/release/storage-summary", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "summary-"));
const directory = name => mkdirSync(join(root, name), { recursive: true });
const write = (name, contents) => writeFileSync(join(root, name), contents);

function check(label, storage = root) {
  const report = stats.computeStats({ root: storage });
  const expected = {
    totals: report.totals,
    projectCount: report.projectCount,
    noteProjects: report.perProject.filter(p => p.notes > 0).length,
    checkpointProjects: report.perProject.filter(p => p.checkpoints > 0).length,
  };
  const result = execFileSync(binary, [storage], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(result), expected);
  if (stats.computeStorageSummary) assert.deepEqual(stats.computeStorageSummary(storage), expected);
  console.log(label, result.trim());
  return expected;
}

function reject(args, status) {
  const result = spawnSync(binary, args, { encoding: "utf8" });
  assert.equal(result.status, status);
  assert.equal(result.stdout, "");
  assert(!result.stderr.includes(root));
}

try {
  check("empty");
  directory("vault/alpha/notes");
  directory("vault/tmp.empty");
  write("vault/alpha/notes/n1.md", "# synthetic");
  write("vault/alpha/notes/n2.md", "");
  write("vault/alpha/notes/skip.txt", "");
  check("partial stores");

  directory("journal/alpha");
  directory("journal/beta");
  directory("checkpoints/beta/snapshots/a");
  directory("checkpoints/beta/snapshots/b");
  write("checkpoints/beta/snapshots/index.json", "{}");
  write("journal/alpha/journal.jsonl", "\n".repeat(9000));
  write("journal/beta/journal.jsonl", "{}\r\n{}\n");
  const small = check("overlap and empty lines");
  if (process.argv.includes("--bench")) benchmark(root, binary, small);
  write("journal/alpha/journal.jsonl", "\n".repeat(9000) + "{");
  check("incomplete append");

  const line = JSON.stringify({ ts: "2026-01-01T00:00:00Z", body: "x".repeat(128) }) + "\n";
  write("journal/alpha/journal.jsonl", line.repeat(100_000));
  const large = check("long history");
  if (process.argv.includes("--bench")) {
    benchmark(root, binary, large);
    for (let i = 0; i < 256; i++) {
      const name = "project-" + i;
      directory("many/vault/" + name + "/notes");
      write("many/vault/" + name + "/notes/n.md", "# synthetic");
      directory("many/journal/" + name);
      write("many/journal/" + name + "/journal.jsonl", line);
      directory("many/checkpoints/" + name + "/snapshots/1");
    }
    const many = join(root, "many");
    benchmark(many, binary, check("256 projects", many));
  }

  reject([], 2);
  reject([root, root], 2);
  reject([join(root, "missing")], 1);
  directory("journal/broken/journal.jsonl");
  reject([root], 1);
  console.log("4 input errors returned no data or paths");
} finally {
  rmSync(root, { recursive: true, force: true });
}
