import fs from "fs/promises";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { fileURLToPath } from "url";
import { describe, it, assert, run } from "../_testkit/harness.mjs";
import { CLIENT_CONFIGS, configureYamlClient, detectClients, runInitWizard, PINNED_PACKAGE } from "../lib/init-wizard.js";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INIT_BIN = path.join(__dirname, "..", "bin", "init.mjs");

async function withTempHome(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dms-hermes-test-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe("init-wizard helper", () => {
  it("detectClients runs without throwing", async () => {
    const clients = await detectClients();
    assert(Array.isArray(clients), "returns array of clients");
  });

  it("CLIENT_CONFIGS targets ~/.hermes/config.yaml for Hermes Agent", () => {
    const hermes = CLIENT_CONFIGS.find((c) => c.name === "Hermes Agent");
    assert(hermes, "Hermes Agent entry exists");
    assert(hermes.type === "yaml", "Hermes Agent uses yaml type");
    assert(hermes.path.endsWith(path.join(".hermes", "config.yaml")), "Hermes path ends with .hermes/config.yaml");
  });

  it("runInitWizard --dry-run previews client setup", async () => {
    const res = await runInitWizard({ dryRun: true });
    assert(typeof res.detectedCount === "number", "returns detectedCount");
    assert(Array.isArray(res.results), "returns results array");
  });

  it("configureYamlClient creates config.yaml when missing", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await configureYamlClient(cfg);
      const content = await fs.readFile(cfg, "utf8");
      assert(content.includes("mcp_servers:"), "has mcp_servers key");
      for (const s of ["project-memory", "devjournal", "checkpoint", "context-pack"]) {
        assert(content.includes(`  ${s}:`), `contains server ${s}`);
        assert(content.includes(`"${PINNED_PACKAGE}", "${s}-mcp"`), `uses pinned package for ${s}`);
      }
      const files = await fs.readdir(path.dirname(cfg));
      assert(files.filter((f) => f.includes(".bak-")).length === 0, "no backup when file did not exist");
    });
  });

  it("configureYamlClient preserves existing settings, comments, and other MCP servers", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const initial = [
        "# Hermes main configuration",
        "model: claude-sonnet-4",
        "provider: openrouter",
        "api_key: placeholder-not-a-secret",
        "",
        "mcp_servers:",
        "  # Existing custom server",
        "  time:",
        '    command: "uvx"',
        '    args: ["mcp-server-time"]',
        "",
      ].join("\n");
      await fs.writeFile(cfg, initial, "utf8");

      await configureYamlClient(cfg);
      const updated = await fs.readFile(cfg, "utf8");
      assert(updated.includes("# Hermes main configuration"), "keeps top comment");
      assert(updated.includes("model: claude-sonnet-4"), "keeps model");
      assert(updated.includes("provider: openrouter"), "keeps provider");
      assert(updated.includes("api_key: placeholder-not-a-secret"), "keeps api_key");
      assert(updated.includes("# Existing custom server"), "keeps server comment");
      assert(updated.includes("  time:"), "keeps existing time server");
      assert(updated.includes("  project-memory:"), "adds project-memory");
      assert(updated.includes("  devjournal:"), "adds devjournal");
      assert(updated.includes("  checkpoint:"), "adds checkpoint");
      assert(updated.includes("  context-pack:"), "adds context-pack");

      const files = await fs.readdir(path.dirname(cfg));
      assert(files.filter((f) => f.includes(".bak-")).length === 1, "creates one backup");
    });
  });

  it("configureYamlClient is idempotent when run twice", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await configureYamlClient(cfg);
      const first = await fs.readFile(cfg, "utf8");
      await configureYamlClient(cfg);
      const second = await fs.readFile(cfg, "utf8");
      assert(first === second, "second run produces identical content");
      const files = await fs.readdir(path.dirname(cfg));
      assert(files.filter((f) => f.includes(".bak-")).length === 0, "no backup when nothing changed");
    });
  });

  it("configureYamlClient refuses invalid YAML without modifying file or backing up", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const broken = "model: \"unclosed quote\nprovider: openrouter\n";
      await fs.writeFile(cfg, broken, "utf8");

      let threw = false;
      try {
        await configureYamlClient(cfg);
      } catch (e) {
        threw = /invalid YAML/i.test(e.message);
      }
      assert(threw, "throws invalid YAML error");
      const after = await fs.readFile(cfg, "utf8");
      assert(after === broken, "leaves broken file unchanged");
      const files = await fs.readdir(path.dirname(cfg));
      assert(files.filter((f) => f.includes(".bak-")).length === 0, "does not create backup on invalid YAML");
    });
  });

  it("init CLI --dry-run writes nothing and leaves legacy config.json untouched", async () => {
    await withTempHome(async (home) => {
      const hermesDir = path.join(home, ".hermes");
      await fs.mkdir(hermesDir, { recursive: true });
      const legacyJson = path.join(hermesDir, "config.json");
      await fs.writeFile(legacyJson, '{"mcpServers":{}}\n', "utf8");

      const { stdout } = await execFileAsync("node", [INIT_BIN, "--dry-run"], {
        env: { ...process.env, HOME: home, DEV_MCP_NO_UPDATE_CHECK: "1" },
      });
      assert(stdout.includes("config.yaml"), "dry-run mentions config.yaml");

      let yamlExists = true;
      try {
        await fs.access(path.join(hermesDir, "config.yaml"));
      } catch {
        yamlExists = false;
      }
      assert(!yamlExists, "dry-run does not create config.yaml");
      const files = await fs.readdir(hermesDir);
      assert(files.length === 1 && files[0] === "config.json", "only untouched config.json exists");
    });
  });
});

const { fail } = await run();
process.exit(fail > 0 ? 1 : 0);
