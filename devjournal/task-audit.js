import { extractTaskPrefix, taskKey } from "../lib/task-prefix.js";
export { extractTaskPrefix, validateTaskPrefix } from "../lib/task-prefix.js";

export function findStaleTasks(entries) {
  const starts = new Map();
  const stale = [];
  for (const entry of entries || []) {
    const prefix = extractTaskPrefix(entry.title);
    if (!prefix) continue;
    const key = taskKey(entry.title);
    const titleStatus = String(entry.title).slice(prefix.length).trim().match(/^(START|DONE|BLOCKED)\b/i)?.[1];
    const type = String(titleStatus || entry.type || "").toLowerCase();
    if (type === "start") {
      starts.set(key, { ...entry, prefix });
    } else if (type === "done" || type === "blocked" || type === "blocker") {
      starts.delete(key);
    }
  }
  for (const entry of starts.values()) stale.push({ prefix: entry.prefix, title: entry.title, ts: entry.ts });
  return stale;
}
