// Optional Linux measurements. CLI wall time includes GNU time and process
// startup. The persistent Node comparison includes the cost of spawning Rust.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as stats from "../../lib/stats.js";

const cli = fileURLToPath(new URL("../../bin/stats.mjs", import.meta.url));

function median(samples) {
  return samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
}

function measure(label, run) {
  const elapsed = [];
  const memory = [];
  run(); // warm filesystem caches
  for (let i = 0; i < 11; i++) {
    const start = performance.now();
    const peak = run();
    elapsed.push(performance.now() - start);
    if (peak !== undefined) memory.push(peak);
  }
  const rss = memory.length ? ", median peak RSS " + median(memory) + " KiB" : "";
  console.log(label + ": median " + median(elapsed).toFixed(3) + " ms" + rss);
}

export function benchmark(root, binary, expected) {
  function timed(command, args) {
    const result = spawnSync("/usr/bin/time", ["-f", "%M", command, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, "GNU time or the measured command failed");
    assert.deepEqual(JSON.parse(result.stdout).totals, expected.totals);
    const peak = Number(result.stderr.trim());
    assert(peak > 0, "Expected peak RSS in KiB");
    return peak;
  }
  measure("Node CLI (detailed report)", () => timed(process.execPath, [cli, "--root", root, "--json"]));
  measure("Rust CLI (counters only)", () => timed(binary, [root]));

  if (stats.computeStorageSummary) {
    measure("Node in process", () => {
      assert.deepEqual(stats.computeStorageSummary(root), expected);
    });
    measure("Rust child from Node", () => {
      assert.deepEqual(JSON.parse(execFileSync(binary, [root])), expected);
    });
  }
}
