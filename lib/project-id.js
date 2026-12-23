import crypto from "crypto";
import fs from "fs";
import path from "path";

const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

/**
 * Look up `.dms.json` walking upward from `startDir`.
 * Returns a validated canonical `projectId` string if present, else null.
 */
export function findCanonicalProjectId(startDir) {
  let cur = path.resolve(startDir || process.cwd());
  for (let i = 0; i < 12; i++) {
    const candidate = path.join(cur, ".dms.json");
    if (fs.existsSync(candidate)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
        const id = typeof parsed?.projectId === "string" ? parsed.projectId.trim() : "";
        if (SAFE_ID_RE.test(id)) return id;
      } catch {
        return null;
      }
      return null;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

/**
 * Canonical project slug:
 * 1. Uses `.dms.json` `projectId` if defined in `dir` or an ancestor.
 * 2. Otherwise falls back to exact legacy `${safeBase}-${sha1(resolved).slice(0, 8)}`.
 */
export function canonicalProjectSlug(dir) {
  const resolved = path.resolve(dir || process.cwd());
  const override = findCanonicalProjectId(resolved);
  if (override) return override;
  const base = path.basename(resolved) || "root";
  const hash = crypto.createHash("sha1").update(resolved).digest("hex").slice(0, 8);
  const safeBase = base.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 40);
  return `${safeBase}-${hash}`;
}
