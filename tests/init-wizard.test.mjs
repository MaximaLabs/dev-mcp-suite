import fs from "fs/promises";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { fileURLToPath } from "url";
import { parse } from "yaml";
import { describe, it, assert, run } from "../_testkit/harness.mjs";
import { CLIENT_CONFIGS, configureOpenCodeClient, configureTomlClient, configureYamlClient, detectClients, pinToml, pinYaml, preparePackage, runInitWizard, updateOpenCode, PINNED_PACKAGE } from "../lib/init-wizard.js";

const execFileAsync = promisify(execFile);
// The init runs below use a temporary HOME; this would send them to the real OpenCode config.
delete process.env.XDG_CONFIG_HOME;
delete process.env.OPENCODE_CONFIG_DIR;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INIT_BIN = path.join(__dirname, "..", "bin", "init.mjs");
const SUITE_SERVERS = ["project-memory", "devjournal", "checkpoint", "context-pack"];

async function withTempHome(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dms-hermes-test-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function assertSuiteServers(parsed) {
  assert(parsed && typeof parsed === "object", "parsed YAML is an object");
  assert(parsed.mcp_servers && typeof parsed.mcp_servers === "object", "mcp_servers is a mapping");
  for (const s of SUITE_SERVERS) {
    const entry = parsed.mcp_servers[s];
    assert(entry && typeof entry === "object", `mcp_servers.${s} exists as direct child`);
    assert(entry.command === "npx", `mcp_servers.${s}.command is npx`);
    assert(
      Array.isArray(entry.args) && entry.args.includes(PINNED_PACKAGE) && entry.args.includes(`${s}-mcp`),
      `mcp_servers.${s}.args uses pinned package`
    );
  }
}

describe("init-wizard helper", () => {
  it("detectClients runs without throwing", async () => {
    const clients = await detectClients();
    assert(Array.isArray(clients), "returns array of clients");
  });

  it("empty home does not invent a Claude Code config", async () => {
    for (const suffix of ["", "/"]) await withTempHome(async (home) => {
      const res = await execFileAsync("node", [INIT_BIN], {
        env: { ...process.env, HOME: home + suffix, DEV_MCP_NO_UPDATE_CHECK: "1" },
      });
      assert(res.stdout.includes("No supported AI client"), "tells the user nothing was detected");
      const entries = await fs.readdir(home);
      assert(!entries.includes(".claude.json"), "does not create ~/.claude.json");
      assert(entries.filter((n) => !n.startsWith(".")).length === 0 && !entries.includes(".claude"), "does not create a client directory");
    });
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
      const parsed = parse(await fs.readFile(cfg, "utf8"));
      assertSuiteServers(parsed);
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
      const parsed = parse(updated);
      assert(updated.includes("# Hermes main configuration"), "keeps top comment");
      assert(updated.includes("# Existing custom server"), "keeps server comment");
      assert(parsed.model === "claude-sonnet-4", "keeps model");
      assert(parsed.provider === "openrouter", "keeps provider");
      assert(parsed.api_key === "placeholder-not-a-secret", "keeps api_key");
      assert(parsed.mcp_servers.time?.command === "uvx", "keeps existing time server");
      assertSuiteServers(parsed);

      const files = await fs.readdir(path.dirname(cfg));
      assert(files.filter((f) => f.includes(".bak-")).length === 1, "creates one backup");
    });
  });

  it("configureYamlClient handles 4-space indented mcp_servers without breaking YAML", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const initial = "mcp_servers:\n    time:\n        command: uvx\nmodel: x\n";
      await fs.writeFile(cfg, initial, "utf8");

      await configureYamlClient(cfg);
      const parsed = parse(await fs.readFile(cfg, "utf8"));
      assert(parsed.model === "x", "keeps model");
      assert(parsed.mcp_servers.time?.command === "uvx", "keeps time server");
      assertSuiteServers(parsed);
    });
  });

  it("configureYamlClient handles column-0 list items (PyYAML default style)", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const initial = "toolsets:\n- hermes-cli\nmodel: x\n";
      await fs.writeFile(cfg, initial, "utf8");

      await configureYamlClient(cfg);
      const parsed = parse(await fs.readFile(cfg, "utf8"));
      assert(Array.isArray(parsed.toolsets) && parsed.toolsets[0] === "hermes-cli", "keeps toolsets list");
      assert(parsed.model === "x", "keeps model");
      assertSuiteServers(parsed);
    });
  });

  it("configureYamlClient handles odd quotes in block scalars and multiline double-quoted strings", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const initial = [
        "prompt: |",
        '  layar 5" saja',
        'greeting: "halo',
        '  dunia"',
        "",
      ].join("\n");
      await fs.writeFile(cfg, initial, "utf8");

      await configureYamlClient(cfg);
      const parsed = parse(await fs.readFile(cfg, "utf8"));
      assert(parsed.prompt.includes('5"'), "keeps block scalar with odd quote");
      assert(parsed.greeting === "halo dunia", "keeps multiline double-quoted string");
      assertSuiteServers(parsed);
    });
  });

  it("configureYamlClient checks only direct children of mcp_servers (nested checkpoint does not shadow)", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const initial = [
        "mcp_servers:",
        "  other:",
        "    command: other-mcp",
        "    env:",
        "      checkpoint: enabled",
        "",
      ].join("\n");
      await fs.writeFile(cfg, initial, "utf8");

      await configureYamlClient(cfg);
      const parsed = parse(await fs.readFile(cfg, "utf8"));
      assert(parsed.mcp_servers.other?.env?.checkpoint === "enabled", "keeps nested checkpoint env");
      assertSuiteServers(parsed);
    });
  });

  it("configureYamlClient preserves CRLF line endings", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      await fs.writeFile(cfg, "model: x\r\nprovider: openrouter\r\n", "utf8");

      await configureYamlClient(cfg);
      const raw = await fs.readFile(cfg, "utf8");
      assert(raw.includes("\r\n"), "preserves CRLF");
      const parsed = parse(raw);
      assert(parsed.model === "x", "keeps model");
      assertSuiteServers(parsed);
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

  it("init moves an unpinned or older Hermes entry to this version and keeps the rest", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const entry = (s, pkg) => [`  ${s}:`, "    command: npx", `    args: ["-y", "-p", ${pkg}, "${s}-mcp"]  # keep`, "    env:", '      MCP_LOCAL_EMBED: "true"'];
      const before = [
        "model: x  # mine",
        "mcp_servers:",
        ...entry("project-memory", '"@maximalabs/dev-mcp-suite"'),
        ...entry("devjournal", "'@maximalabs/dev-mcp-suite@3.9.0'"),
        "  checkpoint:",
        "    command: checkpoint-mcp",
        "    args: []",
        "  other:",
        '    args: ["@maximalabs/dev-mcp-suite"]',
        "",
      ].join("\n");
      await fs.writeFile(cfg, before, "utf8");
      await configureYamlClient(cfg);
      const after = await fs.readFile(cfg, "utf8");
      const pin = JSON.stringify(PINNED_PACKAGE);
      const expected = before.replace('"@maximalabs/dev-mcp-suite"', pin).replace("'@maximalabs/dev-mcp-suite@3.9.0'", pin);
      assert(after.startsWith(expected.trimEnd()), "only the two package entries changed");
      assert(parse(after).mcp_servers["context-pack"].args.includes(PINNED_PACKAGE), "the missing server is added");
      assert(parse(after).mcp_servers.checkpoint.command === "checkpoint-mcp", "a global install is left alone");
      await configureYamlClient(cfg);
      assert((await fs.readFile(cfg, "utf8")) === after, "a second run changes nothing");
      assert((await fs.readdir(path.dirname(cfg))).filter((f) => f.includes(".bak-")).length === 1, "one backup");
    });
  });

  it("init moves an unpinned or older Codex entry to this version and keeps the rest", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".codex", "config.toml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const before = [
        'model = "x" # mine',
        "[mcp_servers.project-memory]",
        'command = "npx"',
        'args = ["-y", "-p", "@maximalabs/dev-mcp-suite", "project-memory-mcp"]',
        '# args = ["@maximalabs/dev-mcp-suite"]',
        "[mcp_servers.devjournal]",
        'args = ["-y", "-p", "@maximalabs/dev-mcp-suite@4.0.1", "devjournal-mcp"]',
        "[mcp_servers.other]",
        'args = ["@maximalabs/dev-mcp-suite"]',
        "",
      ].join("\r\n");
      await fs.writeFile(cfg, before, { mode: 0o640 });
      await fs.chmod(cfg, 0o640);
      await configureTomlClient(cfg);
      const after = await fs.readFile(cfg, "utf8");
      const lines = after.split("\r\n");
      assert(lines[3].includes(`"${PINNED_PACKAGE}"`) && lines[6].includes(`"${PINNED_PACKAGE}"`), "both entries moved");
      assert(after.split(PINNED_PACKAGE).length === 3, "comments and other servers are left alone");
      assert(lines[0] === 'model = "x" # mine' && lines.length === 10, "the rest stays");
      assert(((await fs.stat(cfg)).mode & 0o777) === 0o640, "keeps the file mode");
      await configureTomlClient(cfg);
      assert((await fs.readFile(cfg, "utf8")) === after, "a second run changes nothing");
    });
  });

  it("a Codex config changes only inside the args of a suite server", () => {
    const old = "@maximalabs/dev-mcp-suite@4.0.2";
    const keep = [
      "[mcp_servers.checkpoint]",
      `env = { LABEL = "testing \\"${old}\\"", OTHER = "${old}" }`,
      `note = \'\'\'`,
      "[mcp_servers.devjournal]",
      `args = ["${old}"]`,
      `\'\'\'`,
      `args = ["-y"] # "${old}"`,
      "[other]",
      `args = ["${old}"]`,
      "",
    ].join("\n").replaceAll("\\'", "'");
    assert(pinToml(keep) === keep, "nothing to change");
    const many = `[mcp_servers."checkpoint"]\nargs = [\n  '-y', # "${old}" ]\n  '--package=${old}',\n  "checkpoint-mcp",\n]\nenv = { A = "${old}" }\n`;
    assert(pinToml(many) === many.replace(`'--package=${old}'`, `'--package=${PINNED_PACKAGE}'`), "a multi-line array with the equals form");
  });

  it("a quoted args key and an npm range move too", () => {
    const text = `[mcp_servers.checkpoint]\n"args" = ["-p", "@maximalabs/dev-mcp-suite@>=4.0.1 <5"]\n`;
    assert(pinToml(text) === `[mcp_servers.checkpoint]\n"args" = ["-p", "${PINNED_PACKAGE}"]\n`, pinToml(text));
  });

  it("a Hermes entry with the equals form or an alias moves too, and its anchor stays", () => {
    const old = "@maximalabs/dev-mcp-suite@4.0.2";
    const before = `x: &pkg "${old}"\nmcp_servers:\n  checkpoint:\n    args: ["-y", "-p", *pkg, "checkpoint-mcp"]\n  devjournal:\n    args:\n      - -y\n      - --package=${old}\n      - devjournal-mcp\n`;
    const after = before.replace("*pkg", JSON.stringify(PINNED_PACKAGE)).replace(`--package=${old}`, JSON.stringify(`--package=${PINNED_PACKAGE}`));
    assert(pinYaml(before) === after, pinYaml(before));
  });

  it("a new Codex config gets all four servers with this version", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".codex", "config.toml");
      await configureTomlClient(cfg);
      const text = await fs.readFile(cfg, "utf8");
      for (const s of SUITE_SERVERS) assert(text.includes(`[mcp_servers.${s}]`), s);
      assert(text.split(PINNED_PACKAGE).length === 5, "four pinned entries");
    });
  });

  it("init downloads exactly the version it wrote, once, and only with a network", async () => {
    const calls = [];
    const run = async (args) => { calls.push(args); return calls.length === 1; };
    assert(await preparePackage({ run, env: {} }) === "ready", "ready");
    assert(calls.length === 1 && calls[0].includes(PINNED_PACKAGE) && calls[0].includes("--version"), "one download, no server started");
    assert(await preparePackage({ run, env: {} }) === "failed", "a failed download is reported");
    assert(await preparePackage({ run, env: { NO_NETWORK: "1" } }) === "skipped" && calls.length === 2, "offline stays offline");
  });

  it("every client example in the README names this version", async () => {
    const readme = await fs.readFile(path.join(__dirname, "..", "README.md"), "utf8");
    const examples = readme.match(/"@maximalabs\/dev-mcp-suite[^"]*"/g) || [];
    assert(examples.length === 16, `16 examples, found ${examples.length}`);
    assert(examples.every((e) => e === `"${PINNED_PACKAGE}"`), "all pinned to the package version");
  });

  const openCodeEntry = (name) => ({ type: "local", command: ["npx", "-y", "-p", PINNED_PACKAGE, `${name}-mcp`] });
  const openCodeFile = async (home, name, text) => {
    const file = path.join(home, ".config", "opencode", name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (text !== undefined) await fs.writeFile(file, text, "utf8");
    return file;
  };

  it("init sets up OpenCode in a form that every OpenCode version reads", async () => {
    await withTempHome(async (home) => {
      const cfg = await openCodeFile(home, "opencode.json");
      const env = { ...process.env, HOME: home, DEV_MCP_NO_UPDATE_CHECK: "1", DEV_MCP_NO_PREPARE: "1" };
      const preview = await execFileAsync("node", [INIT_BIN, "--dry-run"], { env });
      assert(preview.stdout.includes("OpenCode") && (await fs.readdir(path.dirname(cfg))).length === 0, "a preview writes nothing");
      await execFileAsync("node", [INIT_BIN], { env });
      const first = await fs.readFile(cfg, "utf8");
      const { mcp } = JSON.parse(first);
      for (const s of SUITE_SERVERS) assert(JSON.stringify(mcp[s]) === JSON.stringify(openCodeEntry(s)), `${s} is set up`);
      await execFileAsync("node", [INIT_BIN], { env });
      assert(await fs.readFile(cfg, "utf8") === first, "a second run changes nothing");
      assert((await fs.readdir(path.dirname(cfg))).length === 1, "and makes no backup");
    });
  });

  it("init follows XDG_CONFIG_HOME for OpenCode", async () => {
    await withTempHome(async (home) => {
      await fs.mkdir(path.join(home, "xdg", "opencode"), { recursive: true });
      const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, "xdg"), DEV_MCP_NO_UPDATE_CHECK: "1", DEV_MCP_NO_PREPARE: "1" };
      await execFileAsync("node", [INIT_BIN], { env });
      assert(JSON.parse(await fs.readFile(path.join(home, "xdg", "opencode", "opencode.json"), "utf8")).mcp.checkpoint, "written there");
    });
  });

  it("init follows OPENCODE_CONFIG_DIR, also when the usual folder exists", async () => {
    await withTempHome(async (home) => {
      const usual = await openCodeFile(home, "opencode.json", "{}\n");
      await fs.mkdir(path.join(home, "custom"));
      const env = { ...process.env, HOME: home, OPENCODE_CONFIG_DIR: path.join(home, "custom"), DEV_MCP_NO_UPDATE_CHECK: "1", DEV_MCP_NO_PREPARE: "1" };
      await execFileAsync("node", [INIT_BIN], { env });
      assert(JSON.parse(await fs.readFile(path.join(home, "custom", "opencode.json"), "utf8")).mcp.checkpoint, "written there");
      assert(await fs.readFile(usual, "utf8") === "{}\n", "the unused folder is left alone");
    });
  });

  it("a server with its own settings in OpenCode 1's config.json stays there", async () => {
    for (const override of [false, true]) await withTempHome(async (home) => {
      const plain = (name) => ({ type: "local", command: ["npx", "-y", "-p", "@maximalabs/dev-mcp-suite", `${name}-mcp`] });
      const text = JSON.stringify({ mcp: {
        checkpoint: { type: "local", command: ["npx", "--offline", "-p", "@maximalabs/dev-mcp-suite", "checkpoint-mcp"] },
        "project-memory": { ...plain("project-memory"), environment: { MEMORY_VAULT_DIR: "/fake-private-vault" } },
        devjournal: { ...plain("devjournal"), enabled: false },
        "context-pack": { ...plain("context-pack"), enabled: true },
      } });
      const legacy = await openCodeFile(home, "config.json", text);
      const dir = override ? path.join(home, "custom") : path.dirname(legacy);
      await fs.mkdir(dir, { recursive: true });
      // OpenCode 1 does not read a config.json in the override folder.
      if (override) await fs.writeFile(path.join(dir, "config.json"), '{ "mcp": { "context-pack": { "command": ["mine"] } } }');
      const env = { ...process.env, HOME: home, DEV_MCP_NO_UPDATE_CHECK: "1", DEV_MCP_NO_PREPARE: "1" };
      if (override) env.OPENCODE_CONFIG_DIR = dir;
      const { stdout } = await execFileAsync("node", [INIT_BIN], { env });
      const added = await fs.readFile(path.join(dir, "opencode.json"), "utf8");
      assert(Object.keys(JSON.parse(added).mcp).join() === "context-pack", "only the plain server moves on");
      assert(stdout.includes("project-memory, devjournal, checkpoint: your own settings"), "the user is told");
      assert(!(added + stdout).includes("fake-private"), "no setting is copied or shown");
      assert(await fs.readFile(legacy, "utf8") === text.replaceAll("@maximalabs/dev-mcp-suite", PINNED_PACKAGE), "only the version changes there");
    });
  });

  it("an OpenCode 2 config keeps its comments, other servers and switches", async () => {
    await withTempHome(async (home) => {
      const before = [
        "{",
        "\t// my model",
        '\t"model": "a/b", // @maximalabs/dev-mcp-suite',
        '\t"mcp": {',
        '\t\t"timeout": { "startup": 45000 },',
        '\t\t"servers": {',
        '\t\t\t"checkpoint": { "type": "local", "command": ["npx", "-y", "--package=@maximalabs/dev-mcp-suite@4.0.1", "checkpoint-mcp"], "disabled": true },',
        '\t\t\t"mine": { "type": "local", "command": ["npx", "-p", "@maximalabs/dev-mcp-suite", "x"] }, // keep',
        "\t\t},",
        "\t},",
        "}",
        "",
      ].join("\r\n");
      const cfg = await openCodeFile(home, "opencode.jsonc", before);
      await fs.chmod(cfg, 0o640);
      assert((await configureOpenCodeClient(cfg.slice(0, -1))).path === cfg, "reports the file it wrote");
      const after = await fs.readFile(cfg, "utf8");
      const kept = after.split("\r\n");
      const moved = before.replace("suite@4.0.1", PINNED_PACKAGE.slice("@maximalabs/dev-mcp-".length)).split("\r\n");
      assert(kept.slice(0, 8).join() === moved.slice(0, 8).join(), "the lines before stay byte for byte");
      assert(kept.slice(-4).join() === moved.slice(-4).join(), "and the lines after");
      assert(!/[^\r]\n/.test(after), "line endings stay");
      assert(after.split(PINNED_PACKAGE).length === 5, "four entries on this version, the other server left alone");
      assert(updateOpenCode(after) === after, "nothing left to change");
      assert(!(await fs.readdir(path.dirname(cfg))).includes("opencode.json"), "no second config file");
      assert(process.platform === "win32" || ((await fs.stat(cfg)).mode & 0o777) === 0o640, "the file mode stays");
      const backup = (await fs.readdir(path.dirname(cfg))).find((f) => f.includes(".bak-"));
      assert(await fs.readFile(path.join(path.dirname(cfg), backup), "utf8") === before, "the backup is the old file");
    });
  });

  it("OpenCode servers are updated where they are, in both files and both forms", async () => {
    await withTempHome(async (home) => {
      const old = (name) => ({ type: "local", command: ["npx", "-y", "-p", "@maximalabs/dev-mcp-suite", `${name}-mcp`], enabled: false });
      const json = await openCodeFile(home, "opencode.json", JSON.stringify({ mcp: { devjournal: old("devjournal"), servers: { checkpoint: old("checkpoint") } } }));
      const more = await openCodeFile(home, "opencode.jsonc", '{ "mcp": { "context-pack": { "type": "local", "command": ["context-pack-mcp"] } } }');
      await configureOpenCodeClient(json);
      const a = JSON.parse(await fs.readFile(json, "utf8")).mcp;
      const b = JSON.parse(await fs.readFile(more, "utf8")).mcp;
      assert(a.devjournal.command[3] === PINNED_PACKAGE && a.servers.checkpoint.command[3] === PINNED_PACKAGE, "both moved");
      assert(a.devjournal.enabled === false && Object.keys(a).length === 2, "still off, nothing added here");
      assert(b["context-pack"].command[0] === "context-pack-mcp", "a global install is kept");
      assert(Object.keys(b).sort().join() === "context-pack,project-memory", "only the missing server is added");
    });
  });

  it("an OpenCode config that cannot be edited safely stays as it is", async () => {
    const bad = ['{ "key": "sk-fake-secret", ', "[]", '{ "mcp": [] }', '{ "mcp": {}, "mcp": { "checkpoint": { "command": ["@maximalabs/dev-mcp-suite"] } } }'];
    for (const text of bad) {
      await withTempHome(async (home) => {
        const json = await openCodeFile(home, "opencode.json", '{ "mcp": { "checkpoint": { "command": ["@maximalabs/dev-mcp-suite"] } } }');
        const more = await openCodeFile(home, "opencode.jsonc", text);
        const before = await fs.readFile(json, "utf8");
        const error = await configureOpenCodeClient(json).then(() => null, (e) => e.message);
        assert(error && !error.includes("sk-fake"), `refused without quoting the file: ${text}`);
        assert(await fs.readFile(more, "utf8") === text && await fs.readFile(json, "utf8") === before, "both files unchanged");
        assert((await fs.readdir(path.dirname(json))).length === 2, "no backup or temporary file");
      });
    }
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

  it("runInitWizard continues configuring other clients and exits non-zero without leaking content", async () => {
    await withTempHome(async (home) => {
      const hermesDir = path.join(home, ".hermes");
      const cursorDir = path.join(home, ".cursor");
      await fs.mkdir(hermesDir, { recursive: true });
      await fs.mkdir(cursorDir, { recursive: true });
      await fs.writeFile(path.join(hermesDir, "config.yaml"), 'api_key: "sk-fake-secret-do-not-leak\n', "utf8");

      let exitCode = 0;
      let stdout = "";
      let stderr = "";
      try {
        const res = await execFileAsync("node", [INIT_BIN], {
          env: { ...process.env, HOME: home, DEV_MCP_NO_UPDATE_CHECK: "1", DEV_MCP_NO_PREPARE: "1" },
        });
        stdout = res.stdout;
        stderr = res.stderr;
      } catch (e) {
        exitCode = e.code;
        stdout = e.stdout || "";
        stderr = e.stderr || "";
      }
      assert(exitCode !== 0, "exits non-zero when a client fails");
      assert(!stdout.includes("successfully configured"), "does not claim all clients succeeded");
      assert(stderr.includes("ERROR") && stderr.includes("Hermes Agent"), "reports failed client on stderr");
      assert(!stderr.includes("sk-fake-secret-do-not-leak") && !stdout.includes("sk-fake-secret-do-not-leak"), "does not leak config content");
      const cursorCfg = JSON.parse(await fs.readFile(path.join(cursorDir, "mcp.json"), "utf8"));
      assert(cursorCfg.mcpServers?.["project-memory"]?.command === "npx", "still configures Cursor client");
    });
  });

  it("configureYamlClient preserves unrelated lines byte-for-byte", async () => {
    await withTempHome(async (home) => {
      const cfg = path.join(home, ".hermes", "config.yaml");
      await fs.mkdir(path.dirname(cfg), { recursive: true });
      const longVal = "a".repeat(120);
      const initial = [
        "ver: 010",
        `note: ${longVal}`,
        "mcp_servers:",
        "  time:",
        "    command: uvx",
        "model: keep-me",
        "",
      ].join("\n");
      await fs.writeFile(cfg, initial, "utf8");

      await configureYamlClient(cfg);
      const updated = await fs.readFile(cfg, "utf8");
      assert(updated.includes("ver: 010"), "keeps leading-zero scalar byte-for-byte");
      assert(updated.includes(`note: ${longVal}`), "does not fold long line");
      assertSuiteServers(parse(updated));
    });
  });

  it("configureYamlClient preserves symlink target instead of replacing symlink", async () => {
    await withTempHome(async (home) => {
      const hermesDir = path.join(home, ".hermes");
      await fs.mkdir(hermesDir, { recursive: true });
      const target = path.join(home, "real-config.yaml");
      const link = path.join(hermesDir, "config.yaml");
      await fs.writeFile(target, "model: linked\n", "utf8");
      await fs.symlink(target, link);

      await configureYamlClient(link);
      const st = await fs.lstat(link);
      assert(st.isSymbolicLink(), "config.yaml remains a symlink");
      const parsed = parse(await fs.readFile(target, "utf8"));
      assert(parsed.model === "linked", "target keeps existing setting");
      assertSuiteServers(parsed);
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
