import test from "node:test";
import assert from "node:assert/strict";
import { TOOLS } from "./server.js";

test("centurion MCP wrapper exposes expected tool definitions", () => {
  const names = TOOLS.map((t) => t.name);
  assert.deepEqual(names, [
    "centurion_nodes",
    "centurion_exec",
    "centurion_read",
    "centurion_agent_sessions",
    "centurion_agent_spawn",
    "centurion_agent_output",
    "centurion_agent_input",
    "centurion_agent_kill",
    "centurion_workspaces",
  ]);
  assert.deepEqual(TOOLS.find((t) => t.name === "centurion_exec").args({ node_id: "n1", cmd: "uptime" }), [
    "exec",
    "n1",
    "uptime",
  ]);
  assert.deepEqual(TOOLS.find((t) => t.name === "centurion_agent_input").args({ session_id: "s1", data: "hi" }), [
    "agent",
    "input",
    "s1",
    "hi",
  ]);
  assert.deepEqual(TOOLS.find((t) => t.name === "centurion_workspaces").args({ node_id: "n1" }), [
    "workspaces",
    "list",
    "n1",
  ]);
});
