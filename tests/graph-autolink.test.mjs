import assert from "node:assert/strict";
import fs from "node:fs";

// Quick behavioral check extracted from project-memory/server.js buildGraph logic
const src = fs.readFileSync("project-memory/server.js", "utf8");
assert.match(src, /auto-task/);
assert.match(src, /auto-tag/);
assert.match(src, /prefixRe/);

// Execute buildGraph via minimal prototype bind
const m = src.match(/buildGraph\(index\)\s*\{[\s\S]*?return \{ nodes, edges \};\s*\}/);
assert.ok(m, "buildGraph method should exist");
const buildGraph = new Function("index", m[0].replace(/^buildGraph\(index\)\s*\{/, "").replace(/\}$/, ""));

const index = {
  notes: {
    a: { id: "a", title: "[EGG][dms][v4] Decision", tags: ["architecture"], links: [] },
    b: { id: "b", title: "[EGG][dms][v4] Verification", tags: ["testing"], links: [] },
    c: { id: "c", title: "Other note", tags: ["architecture"], links: [] },
  },
};
const g = buildGraph(index);
assert.equal(g.nodes.length, 3);
assert.ok(g.edges.some((e) => e.kind === "auto-task" && e.from === "a" && e.to === "b"));
assert.ok(g.edges.some((e) => e.kind === "auto-tag" && e.from === "a" && e.to === "c"));
console.log("PASS: tests/graph-autolink.test.mjs");
