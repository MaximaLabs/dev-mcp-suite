import { McpClient, describe, it, assert, assertEqual, assertIncludes, run, tmpDir, rmrf } from "../_testkit/harness.mjs";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { validateTaskPrefix, taskKey } from "../lib/task-prefix.js";
import { findStaleTasks } from "../devjournal/task-audit.js";
import { ensureGraphState } from "../project-memory/graph.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const graph = (index, body = "") => ensureGraphState({ index, projectDir: "/tmp", noteLoader: async () => body });

describe("v3.8 workflow", () => {
  it("links task IDs across agent codes but isolates projects and exact IDs", async () => {
    const notes = Object.fromEntries([
      ["a", "[BE][demo][42] Start"], ["b", "[QA][demo][42] Review"],
      ["c", "[BE][other][42] Other"], ["d", "[BE][demo][420] Different"],
    ].map(([id, title]) => [id, { id, title, file: id + ".md" }]));
    await graph({ notes });
    assertEqual(notes.a.links.length, 1);
    assertEqual(notes.a.links[0].ref, "b");
    assertEqual(notes.b.backlinks[0].id, "a");
    assertEqual((notes.c.links || []).length, 0);
    assertEqual((notes.d.links || []).length, 0);
    const split = Object.fromEntries([
      ["e", "[BE][a/b][c] One"], ["f", "[QA][a/b][c] Two"],
      ["g", "[BE][a][b/c] Different"],
    ].map(([id, title]) => [id, { id, title, file: id + ".md" }]));
    await graph({ notes: split });
    assertEqual(split.e.links.length, 1);
    assertEqual(split.e.links[0].ref, "f");
    assertEqual((split.g.links || []).length, 0);
  });

  it("deduplicates explicit links, removes obsolete automatic links and is idempotent", async () => {
    const index = { notes: {
      abc123: { id: "abc123", title: "Same", tags: [" Shared ", ""], file: "a.md" },
      def456: { id: "def456", title: "Same", tags: ["shared"], file: "b.md" },
    } };
    const loader = async (_dir, file) => file === "a.md" ? "See [[def456]]" : "";
    const args = { index, projectDir: "/tmp", noteLoader: loader };
    await ensureGraphState(args);
    assertEqual(index.notes.abc123.links.length, 1);
    assertEqual(index.notes.def456.links[0].ref, "abc123");
    assertEqual((await ensureGraphState(args)).changed, false);
    index.notes.def456.tags = [];
    await ensureGraphState(args);
    assertEqual(index.notes.abc123.links[0].ref, "def456");
    assertEqual(index.notes.def456.links.length, 0);
    assertEqual(index.notes.abc123.backlinks.length, 0);
    assertEqual(index.notes.def456.backlinks.length, 1);
    index.notes.def456.tags = ["shared"];
    index.notes.def456.title = "[BE][demo][task] Renamed duplicate title";
    await ensureGraphState(args);
    assertEqual(index.notes.abc123.links.length, 1);
    assertEqual(index.notes.abc123.links[0].ref, "def456");
    index.notes.abc123.tags = [];
    index.notes.def456.tags = [];
    await ensureGraphState(args);
    assertEqual(index.notes.abc123.links.length, 1);
    assertEqual(index.notes.abc123.links[0].ref, "def456");
    assertEqual(index.notes.def456.links.length, 0);
    index.notes.def456.tags = ["shared"];
    index.notes.def456.title = "[BE][demo][task] Renamed duplicate title";
    await ensureGraphState(args);
    assertEqual(index.notes.abc123.links.length, 1);
    assertEqual(index.notes.abc123.links[0].ref, "def456");
  });

  it("rejects malformed prefixes with each enabled flag and leaves other values disabled", () => {
    for (const enabled of ["1", "true", "YES", " on "]) {
      for (const title of ["Legacy", "[BE][][42] Empty", "[BE][demo][ ] Empty", "[BE][bad[x]][42] Nested"]) {
        let rejected = false;
        try { validateTaskPrefix(title, { DEV_MCP_REQUIRE_PREFIX: enabled }); } catch { rejected = true; }
        assert(rejected, title);
      }
      validateTaskPrefix("[BE][demo][42] Good", { DEV_MCP_REQUIRE_PREFIX: enabled });
    }
    for (const disabled of ["", "0", "false", "off", "maybe"]) {
      validateTaskPrefix("Legacy", { DEV_MCP_REQUIRE_PREFIX: disabled });
    }
    assert(taskKey("[BE][a/b][c]") !== taskKey("[BE][a][b/c]"), "task keys must not collide");
  });

  it("handles title statuses, repeated starts, closures, reopen and legacy entries", () => {
    const entries = [
      { title: "[BE][demo][42] START", type: "note", ts: "1" },
      { title: "[QA][demo][42] DONE", type: "note", ts: "2" },
      { title: "[BE][demo][42] START again", type: "note", ts: "3" },
      { title: "[BE][demo][42] Work", type: "START", ts: "4" },
      { title: "[BE][other][42] BLOCKED", type: "note", ts: "5" },
      { title: "Legacy START", type: "start", ts: "6" },
    ];
    assertEqual(findStaleTasks(entries).length, 1);
    assertEqual(findStaleTasks(entries)[0].ts, "4");
    entries.push({ title: "[QA][demo][42] Stop", type: "blocker", ts: "7" });
    assertEqual(findStaleTasks(entries).length, 0);
    assertEqual(findStaleTasks([{ title: "[BE][demo][x] STARTING", type: "note" }]).length, 0);
  });

  it("journal_stale_tasks reads full history, isolates directories and does not write", async () => {
    const store = tmpDir("v38-journal-");
    const client = new McpClient(path.join(root, "devjournal/server.js"), { JOURNAL_DIR: store, DEV_MCP_REQUIRE_PREFIX: "0" });
    await client.start();
    try {
      await client.callTool("journal_log", { dir: "/tmp/v38-a", title: "[BE][demo][old] START" });
      const slug = fs.readdirSync(store)[0];
      const file = path.join(store, slug, "journal.jsonl");
      fs.appendFileSync(file, (JSON.stringify({ type: "note", title: "Legacy", ts: "2" }) + "\n").repeat(10001));
      const before = fs.readFileSync(file, "utf8");
      const stale = await client.callTool("journal_stale_tasks", { dir: "/tmp/v38-a" });
      assert(!stale.isError);
      assertIncludes(stale.text, "[BE][demo][old] START");
      assertEqual(fs.readFileSync(file, "utf8"), before);
      assertIncludes((await client.callTool("journal_stale_tasks", { dir: "/tmp/v38-b" })).text, "No stale");
      await client.callTool("journal_log", { dir: "/tmp/v38-a", title: "[QA][demo][old] BLOCKED" });
      assertIncludes((await client.callTool("journal_stale_tasks", { dir: "/tmp/v38-a" })).text, "No stale");
    } finally { await client.stop(); rmrf(store); }
  });

  for (const service of ["devjournal", "project-memory"]) {
    it(service + " enforces opt-in guard before persistence and preserves existing reads", async () => {
      const store = tmpDir("v38-guard-");
      const journal = service === "devjournal";
      const env = { [journal ? "JOURNAL_DIR" : "MEMORY_VAULT_DIR"]: store, DEV_MCP_REQUIRE_PREFIX: "1" };
      const client = new McpClient(path.join(root, service, "server.js"), env);
      await client.start();
      try {
        const tool = journal ? "journal_log" : "memory_save";
        const args = { dir: "/tmp/v38-guard", title: "Legacy", ...(journal ? {} : { content: "Local note" }) };
        const rejected = await client.callTool(tool, args);
        assert(rejected.isError);
        assertIncludes(rejected.text, "[KODE][project][task-id]");
        assertEqual(fs.readdirSync(store).length, 0);
        const accepted = await client.callTool(tool, { ...args, title: "[BE][demo][guard] Valid" });
        assert(!accepted.isError, accepted.text);
        const read = await client.callTool(journal ? "journal_resume" : "memory_list", { dir: args.dir });
        assert(!read.isError, read.text);
        assertIncludes(read.text, "Valid");
      } finally { await client.stop(); rmrf(store); }
    });
  }
});

await run();
