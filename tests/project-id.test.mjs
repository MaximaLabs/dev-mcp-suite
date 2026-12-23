import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalProjectSlug } from "../lib/project-id.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dms-pid-"));
try {
  // 1. Without .dms.json: exact legacy basename-hash8
  const plain = path.join(tmp, "alpha-app");
  fs.mkdirSync(plain, { recursive: true });
  const expectedHash = crypto.createHash("sha1").update(path.resolve(plain)).digest("hex").slice(0, 8);
  assert.equal(canonicalProjectSlug(plain), `alpha-app-${expectedHash}`);

  // 2. With .dms.json in parent: same canonical ID across root and nested subdir
  const repoRoot = path.join(tmp, "moved-repo");
  const subDir = path.join(repoRoot, "packages", "api");
  fs.mkdirSync(subDir, { recursive: true });
  fs.writeFileSync(path.join(repoRoot, ".dms.json"), JSON.stringify({ projectId: "acme-core" }), "utf8");
  assert.equal(canonicalProjectSlug(repoRoot), "acme-core");
  assert.equal(canonicalProjectSlug(subDir), "acme-core");

  // 3. Invalid projectId falls back safely to legacy hash
  const bad = path.join(tmp, "bad-id");
  fs.mkdirSync(bad, { recursive: true });
  fs.writeFileSync(path.join(bad, ".dms.json"), JSON.stringify({ projectId: "../escape" }), "utf8");
  const badHash = crypto.createHash("sha1").update(path.resolve(bad)).digest("hex").slice(0, 8);
  assert.equal(canonicalProjectSlug(bad), `bad-id-${badHash}`);

  console.log("PASS: tests/project-id.test.mjs");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
