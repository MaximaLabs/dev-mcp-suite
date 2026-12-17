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

// Dirty unstaged paths are parsed exactly and still surface in briefs.
fs.appendFileSync(path.join(root, "lib.js"), "// dirty unstaged edit\n");
const dirtyState = buildIndex(root).index.git;
check("unstaged dirty path parsed exactly", dirtyState.dirty.includes("lib.js") && dirtyState.dirty.includes("util.js"));
const dirtyBrief = brief(root, "zzzzzz-no-symbol-match");
check("dirty file surfaces in otherwise unmatched brief", dirtyBrief.text.includes("lib.js"));

// New multiline, side-effect, and dynamic JavaScript imports produce edges.
fs.writeFileSync(path.join(root, "launcher.js"),
  "import {\n  multi\n} from './multi-target.js';\nimport './side-effect.js';\nconst loaded = import('./server-entry.js');\nexport function launch() { return multi; }\n");
fs.writeFileSync(path.join(root, "multi-target.js"), "export const multi = 1;\n");
fs.writeFileSync(path.join(root, "side-effect.js"), "export const side = 1;\n");
fs.writeFileSync(path.join(root, "server-entry.js"), "export const server = 1;\n");
const importEdges = buildIndex(root).index.files["launcher.js"].edges;
check("multiline import edge resolved", importEdges.includes("multi-target.js"));
check("side-effect import edge resolved", importEdges.includes("side-effect.js"));
check("dynamic import edge resolved", importEdges.includes("server-entry.js"));

// Unborn git branches still expose branch and staged dirty state.
const unborn = fs.mkdtempSync(path.join(os.tmpdir(), "repo-index-unborn-"));
execFileSync("git", ["init", "-q"], { cwd: unborn });
fs.writeFileSync(path.join(unborn, "src.js"), "export function stagedWork() {}\n");
execFileSync("git", ["add", "src.js"], { cwd: unborn });
const unbornBrief = brief(unborn, "stagedWork");
check("unborn branch labelled distinctly", unbornBrief.text.includes("HEAD unborn"));
check("staged file in unborn branch surfaces", unbornBrief.text.includes("src.js"));
fs.rmSync(unborn, { recursive: true, force: true });

// Dedicated decisions keep priority over long project guidance.
const crowded = fs.mkdtempSync(path.join(os.tmpdir(), "repo-index-crowded-"));
fs.writeFileSync(path.join(crowded, "code.js"), "export function decisionPriority() {}\n");
fs.writeFileSync(path.join(crowded, "AGENTS.md"), `# Agents\n${Array.from({ length: 24 }, (_, i) => `- Long guidance bullet ${i} ${"x".repeat(70)}`).join("\n")}\n`);
fs.mkdirSync(path.join(crowded, ".dev-mcp"), { recursive: true });
fs.writeFileSync(path.join(crowded, ".dev-mcp", "decisions.md"), "# Decisions\n- Dedicated decision must survive crowding\n");
const crowdedBrief = brief(crowded, "decisionPriority");
check("dedicated decision survives guidance crowding", crowdedBrief.text.includes("Dedicated decision must survive crowding"));
fs.rmSync(crowded, { recursive: true, force: true });

// Repository symlinks must not redirect index writes outside the checkout.
const symlinked = fs.mkdtempSync(path.join(os.tmpdir(), "repo-index-symlink-"));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "repo-index-outside-"));
fs.writeFileSync(path.join(symlinked, "code.js"), "export function symlinkTarget() {}\n");
fs.symlinkSync(outside, path.join(symlinked, ".dev-mcp"), "dir");
let indexRefused = false;
try { buildIndex(symlinked); } catch (error) { indexRefused = /symlinked repository path/.test(error.message); }
check("symlinked index directory refused", indexRefused);
check("external index target untouched", !fs.existsSync(path.join(outside, "index.json")));
fs.rmSync(symlinked, { recursive: true, force: true });
fs.rmSync(outside, { recursive: true, force: true });

// Enforcement refuses to edit through a symlinked AGENTS.md.
const enforceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "repo-index-enforce-link-"));
const outsideAgents = path.join(enforceRoot, "outside-agents.md");
fs.writeFileSync(outsideAgents, "outside instructions\n");
fs.symlinkSync(outsideAgents, path.join(enforceRoot, "AGENTS.md"));
let enforceRefused = false;
try { enforce(enforceRoot); } catch (error) { enforceRefused = /symlinked repository path/.test(error.message); }
check("symlinked AGENTS.md refused", enforceRefused);
check("external AGENTS.md target untouched", fs.readFileSync(outsideAgents, "utf8") === "outside instructions\n");
fs.rmSync(enforceRoot, { recursive: true, force: true });

// Symlinked decision documents are skipped rather than exposed in briefs.
const decisionRoot = fs.mkdtempSync(path.join(os.tmpdir(), "repo-index-decision-link-"));
const externalDecision = path.join(decisionRoot, "external.md");
fs.mkdirSync(path.join(decisionRoot, ".dev-mcp"), { recursive: true });
fs.writeFileSync(path.join(decisionRoot, "code.js"), "export function decisionLink() {}\n");
fs.writeFileSync(externalDecision, "# External\n- EXTERNAL_DECISION_SECRET\n");
fs.symlinkSync(externalDecision, path.join(decisionRoot, ".dev-mcp", "decisions.md"));
const decisionBrief = brief(decisionRoot, "decisionLink");
check("symlinked decision document not exposed", !decisionBrief.text.includes("EXTERNAL_DECISION_SECRET"));
fs.rmSync(decisionRoot, { recursive: true, force: true });

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
