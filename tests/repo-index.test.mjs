import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { buildIndex, brief, enforce, benchmark, ENFORCE_START } from "../context-pack/repo-index.js";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  ok ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repo-index-"));
fs.mkdirSync(path.join(root, "app/Services"), { recursive: true });
fs.mkdirSync(path.join(root, "resources/views"), { recursive: true });
fs.writeFileSync(path.join(root, "app/Services/JnvExecutionService.php"),
  "<?php\nnamespace App\\Services;\nuse App\\Models\\Order;\nclass JnvExecutionService {\n  public function execute() {}\n}\n");
fs.mkdirSync(path.join(root, "app/Models"), { recursive: true });
fs.writeFileSync(path.join(root, "app/Models/Order.php"), "<?php\nclass Order {}\n");
fs.writeFileSync(path.join(root, "resources/views/audit-log.blade.php"), "<div>audit</div>\n");
fs.writeFileSync(path.join(root, "lib.js"), "import { x } from './util.js';\nexport function main() { return x; }\n");
fs.writeFileSync(path.join(root, "util.js"), "export const x = 1;\n");
fs.writeFileSync(path.join(root, "AGENTS.md"), "# Agents\n- Use Laravel conventions\n");
execFileSync("git", ["init", "-q"], { cwd: root });
execFileSync("git", ["add", "-A"], { cwd: root });
execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"], { cwd: root });

// First build parses everything, records HEAD.
const first = buildIndex(root);
check("first build parses all code files", first.stats.parsed === 5 && first.stats.totalFiles === 5);
check("index is commit-aware", /^[0-9a-f]{40}$/.test(first.stats.head || ""));
check("blade.php indexed", Boolean(first.index.files["resources/views/audit-log.blade.php"]));
check("php symbols extracted", first.index.files["app/Services/JnvExecutionService.php"].symbols.some((s) => s.name === "JnvExecutionService"));
check("js import edge resolved", first.index.files["lib.js"].edges.includes("util.js"));
check("php use edge resolved", first.index.files["app/Services/JnvExecutionService.php"].edges.includes("app/Models/Order.php"));

// Second build reuses everything: the anti-re-read guarantee.
const second = buildIndex(root);
check("warm build re-parses nothing", second.stats.parsed === 0 && second.stats.reused === 5);

// Touch one file: only that file re-parses.
fs.appendFileSync(path.join(root, "util.js"), "export const y = 2;\n");
const third = buildIndex(root);
check("incremental build re-parses only changed file", third.stats.parsed === 1 && third.stats.reused === 4);

// Brief ranks task-relevant files and stays compact.
const b = brief(root, "fix JnvExecutionService execute");
check("brief surfaces relevant file first", b.text.includes("JnvExecutionService.php"));
check("brief includes recorded decisions", b.text.includes("Use Laravel conventions"));
check("brief is far smaller than repo", b.estTokens < 400);

// Enforcement is idempotent.
const e1 = enforce(root);
const e2 = enforce(root);
const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
check("enforce appends block once", e1.action === "appended" && e2.action === "already-current");
check("enforce block present exactly once", agents.split(ENFORCE_START).length === 2);

// Benchmark reports honest cold vs warm numbers.
const bench = benchmark(root, "audit log");
check("benchmark cold counts files", bench.cold.files === 5);
check("benchmark warm re-reads fewer files", bench.warm.files < bench.cold.files);
check("benchmark labels token estimate", /chars\/4/.test(bench.note));

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
