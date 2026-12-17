import fs from "fs";
import path from "path";
import { describe, it, assert, run, tmpDir, rmrf } from "../_testkit/harness.mjs";
import { isNewerVersion, checkForUpdates } from "../lib/update-check.js";

describe("update-check helper", () => {
  it("isNewerVersion compares semver versions correctly", () => {
    assert(isNewerVersion("1.8.2", "1.9.0"), "1.9.0 > 1.8.2");
    assert(isNewerVersion("1.8.2", "2.0.0"), "2.0.0 > 1.8.2");
    assert(isNewerVersion("1.8.2", "1.8.3"), "1.8.3 > 1.8.2");
    assert(!isNewerVersion("1.8.2", "1.8.2"), "1.8.2 is equal");
    assert(!isNewerVersion("1.8.2", "1.8.1"), "1.8.1 is older");
    assert(!isNewerVersion("2.0.0", "1.9.9"), "1.9.9 is older");
  });

  it("checkForUpdates runs without throwing or blocking", async () => {
    try {
      await checkForUpdates();
      assert(true, "checkForUpdates executed safely");
    } catch (e) {
      assert(false, `checkForUpdates threw error: ${e.message}`);
    }
  });

  it("fresh update result prints the fetched version in the install command", async () => {
    const dir = tmpDir("update-check-");
    const keys = ["MCP_ENABLE_UPDATE_CHECK", "MCP_DISABLE_UPDATE_CHECK", "CI", "NO_NETWORK"];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    try {
      process.env.MCP_ENABLE_UPDATE_CHECK = "1";
      delete process.env.MCP_DISABLE_UPDATE_CHECK;
      delete process.env.CI;
      delete process.env.NO_NETWORK;
      const messages = [];
      const cacheFile = path.join(dir, "cache.json");
      await checkForUpdates({
        fetchLatest: async () => "9.9.9",
        cacheFile,
        log: (message) => messages.push(message),
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const output = messages.join("\n");
      assert(output.includes("@9.9.9"), `expected pinned latest version in update command, got: ${output}`);
      assert(!output.includes("@undefined"), "update command must not use an empty cache object");
      assert(JSON.parse(fs.readFileSync(cacheFile, "utf8")).latestVersion === "9.9.9", "cache records fetched version");
    } finally {
      for (const key of keys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      rmrf(dir);
    }
  });
});

const { fail } = await run();
process.exit(fail > 0 ? 1 : 0);
