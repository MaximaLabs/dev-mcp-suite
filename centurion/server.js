import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const CLI = process.env.CENTURION_CLI_BIN || "centurion-cli";

export async function runCenturion(args) {
  const { stdout, stderr } = await execFileAsync(CLI, args, {
    env: process.env,
    timeout: 35_000,
    maxBuffer: 1024 * 1024,
  });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

export const TOOLS = [
  { name: "centurion_nodes", description: "List connected Centurion nodes (JSON)", args: () => ["nodes"] },
  { name: "centurion_exec", description: "Execute command on a Centurion node", args: (p) => ["exec", p.node_id, p.cmd] },
  { name: "centurion_read", description: "Read a file on a Centurion node", args: (p) => ["read", p.node_id, p.path] },
  { name: "centurion_agent_sessions", description: "List active remote agent sessions", args: () => ["agent", "sessions"] },
  { name: "centurion_agent_spawn", description: "Spawn remote agent session", args: (p) => ["agent", "spawn", p.node_id, p.cmd] },
  { name: "centurion_agent_output", description: "Read output from remote agent session", args: (p) => ["agent", "output", p.session_id] },
  { name: "centurion_agent_input", description: "Send input to remote agent session", args: (p) => ["agent", "input", p.session_id, p.data] },
  { name: "centurion_agent_kill", description: "Kill remote agent session", args: (p) => ["agent", "kill", p.session_id] },
  { name: "centurion_workspaces", description: "List bound workspaces (optional node_id)", args: (p = {}) => (p.node_id ? ["workspaces", "list", p.node_id] : ["workspaces", "list"]) },
];
