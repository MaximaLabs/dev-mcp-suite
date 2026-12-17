import { McpClient, describe, it, assert, assertIncludes, run, tmpDir, rmrf } from "../_testkit/harness.mjs";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(__dirname, "server.js");
const STORE = tmpDir("cp-store-");
const PROJ = tmpDir("cp-proj-");

// seed project files
fs.mkdirSync(path.join(PROJ, "src"), { recursive: true });
fs.writeFileSync(path.join(PROJ, "src", "a.txt"), "original A\n");
fs.writeFileSync(path.join(PROJ, "README.md"), "# Title\n");

const client = new McpClient(SERVER, { CHECKPOINT_DIR: STORE });
let cpId = "";

describe("checkpoint", () => {
  it("lists expected tools", async () => {
    const tools = await client.listTools();
    for (const t of ["checkpoint_create", "checkpoint_list", "checkpoint_restore", "checkpoint_diff", "checkpoint_delete"])
      assert(tools.includes(t), `missing ${t}`);
  });

  it("creates a checkpoint", async () => {
    const r = await client.callTool("checkpoint_create", { dir: PROJ, label: "baseline" });
    assertIncludes(r.text, "Checkpoint");
    assertIncludes(r.text, "Files stored: 2");
    cpId = (r.text.match(/Checkpoint (\S+) created/) || [])[1] || "";
    assert(cpId, "could not parse checkpoint id");
  });

  it("diff detects add/modify/delete", async () => {
    fs.writeFileSync(path.join(PROJ, "src", "a.txt"), "CHANGED A\n");
    fs.writeFileSync(path.join(PROJ, "src", "new.txt"), "brand new\n");
    fs.rmSync(path.join(PROJ, "README.md"));
    const r = await client.callTool("checkpoint_diff", { dir: PROJ, id: cpId });
    assertIncludes(r.text, "Added (1)");
    assertIncludes(r.text, "src/new.txt");
    assertIncludes(r.text, "Modified (1)");
    assertIncludes(r.text, "src/a.txt");
    assertIncludes(r.text, "Deleted (1)");
    assertIncludes(r.text, "README.md");
  });

  it("restores with clean (revert + remove new)", async () => {
    const r = await client.callTool("checkpoint_restore", { dir: PROJ, id: cpId, clean: true });
    assertIncludes(r.text, "Restored 2 files");
    assert(fs.readFileSync(path.join(PROJ, "src", "a.txt"), "utf8").includes("original A"), "a.txt not reverted");
    assert(fs.existsSync(path.join(PROJ, "README.md")), "README not restored");
    assert(!fs.existsSync(path.join(PROJ, "src", "new.txt")), "new.txt not removed");
  });

  it("refuses to restore through symlinked project paths", async () => {
    const outside = tmpDir("cp-outside-");
    const victim = path.join(outside, "a.txt");
    fs.writeFileSync(victim, "outside victim\n");
    fs.rmSync(path.join(PROJ, "src"), { recursive: true, force: true });
    fs.symlinkSync(outside, path.join(PROJ, "src"), "dir");
    const r = await client.callTool("checkpoint_restore", { dir: PROJ, id: cpId });
    assert(r.isError, "expected symlinked restore path to be rejected");
    assertIncludes(r.text, "symlinked path");
    assert(fs.readFileSync(victim, "utf8") === "outside victim\n", "outside file must not be overwritten");
    fs.rmSync(path.join(PROJ, "src"), { force: true });
    fs.mkdirSync(path.join(PROJ, "src"), { recursive: true });
    rmrf(outside);
  });

  it("clean restore recovers when a file replaces a checkpointed directory", async () => {
    fs.rmSync(path.join(PROJ, "src"), { recursive: true, force: true });
    fs.writeFileSync(path.join(PROJ, "src"), "replacement file\n");
    const r = await client.callTool("checkpoint_restore", { dir: PROJ, id: cpId, clean: true });
    assert(!r.isError, r.text);
    assert(fs.readFileSync(path.join(PROJ, "src", "a.txt"), "utf8").includes("original A"), "blocked file not restored");
  });

  it("restores after the whole project directory is deleted", async () => {
    const missingProj = tmpDir("cp-missing-proj-");
    fs.writeFileSync(path.join(missingProj, "keep.txt"), "recover me\n");
    const created = await client.callTool("checkpoint_create", { dir: missingProj, label: "missing-root" });
    assert(!created.isError, created.text);
    const missingId = (created.text.match(/Checkpoint (\S+) created/) || [])[1] || "";
    assert(missingId, "could not parse missing-root checkpoint id");
    fs.rmSync(missingProj, { recursive: true, force: true });
    const r = await client.callTool("checkpoint_restore", { dir: missingProj, id: missingId });
    assert(!r.isError, r.text);
    assert(fs.readFileSync(path.join(missingProj, "keep.txt"), "utf8") === "recover me\n", "deleted project file not restored");
    rmrf(missingProj);
  });

  it("root-anchored gitignore rules do not ignore nested directories", async () => {
    const gitProj = tmpDir("cp-gitignore-proj-");
    fs.mkdirSync(path.join(gitProj, "fixtures"), { recursive: true });
    fs.mkdirSync(path.join(gitProj, "packages", "example", "fixtures"), { recursive: true });
    fs.writeFileSync(path.join(gitProj, ".gitignore"), "/fixtures/\n");
    fs.writeFileSync(path.join(gitProj, "fixtures", "root.json"), "{}\n");
    fs.writeFileSync(path.join(gitProj, "packages", "example", "fixtures", "cases.json"), "{}\n");
    const created = await client.callTool("checkpoint_create", { dir: gitProj, label: "ignore-rules" });
    assert(!created.isError, created.text);
    assertIncludes(created.text, "Files stored: 2");
    const ignoreId = (created.text.match(/Checkpoint (\S+) created/) || [])[1] || "";
    fs.rmSync(path.join(gitProj, "packages", "example", "fixtures", "cases.json"));
    const diff = await client.callTool("checkpoint_diff", { dir: gitProj, id: ignoreId });
    assertIncludes(diff.text, "packages/example/fixtures/cases.json");
    rmrf(gitProj);
  });

  it("rejects project roots resolving outside allowed directories", async () => {
    const holder = tmpDir("cp-root-link-");
    const link = path.join(holder, "root-link");
    fs.symlinkSync("/", link, "dir");
    const r = await client.callTool("checkpoint_create", { dir: link, label: "escape" });
    assert(r.isError, "expected symlinked root outside allowed dirs to be rejected");
    assertIncludes(r.text, "Directory not allowed");
    rmrf(holder);
  });

  it("errors on unknown id", async () => {
    const r = await client.callTool("checkpoint_diff", { dir: PROJ, id: "nope-123" });
    assert(r.isError, "expected error flag");
    assertIncludes(r.text, "not found");
  });

  it("deletes the checkpoint", async () => {
    const r = await client.callTool("checkpoint_delete", { dir: PROJ, id: cpId });
    assertIncludes(r.text, "Deleted checkpoint");
    const r2 = await client.callTool("checkpoint_list", { dir: PROJ });
    assertIncludes(r2.text, "No checkpoints");
  });
});

await client.start();
const { fail } = await run();
await client.stop();
rmrf(STORE); rmrf(PROJ);
process.exit(fail > 0 ? 1 : 0);
