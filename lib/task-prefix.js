// Shared title convention; disabled unless explicitly enabled.
export function extractTaskPrefix(title) {
  return String(title || "").match(/^\[[A-Za-z0-9_-]+\]\[[^\[\]\s]+\]\[[^\[\]\s]+\]/)?.[0] || null;
}

export function taskKey(title) {
  const prefix = extractTaskPrefix(title);
  return prefix ? JSON.stringify(prefix.slice(1, -1).split("][").slice(1)) : null;
}

export function validateTaskPrefix(title, env = process.env) {
  const enabled = /^(1|true|yes|on)$/i.test(String(env.DEV_MCP_REQUIRE_PREFIX || "").trim());
  if (!enabled || extractTaskPrefix(title)) return;
  throw new Error("Title must start with [KODE][project][task-id] while DEV_MCP_REQUIRE_PREFIX=1.");
}
