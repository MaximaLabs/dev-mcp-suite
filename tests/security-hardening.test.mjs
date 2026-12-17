import fs from "fs";
import net from "net";
import path from "path";
import { describe, it, assert, run, tmpDir, rmrf } from "../_testkit/harness.mjs";
import { configureJsonClient, PINNED_PACKAGE } from "../lib/init-wizard.js";
import { startUiServer } from "../lib/ui-server.js";
import { compressJournalEntries } from "../devjournal/compress.js";

const DIR = tmpDir("hardening-");

describe("security hardening", () => {
  it("init wizard pins package version", async () => {
    assert(/@maximalabs\/dev-mcp-suite@\d+\.\d+\.\d+$/.test(PINNED_PACKAGE), PINNED_PACKAGE);
  });

  it("init wizard refuses invalid JSON and backs up valid config", async () => {
    const bad = path.join(DIR, "bad.json");
    fs.writeFileSync(bad, "{not json");
    let threw = false;
    try { await configureJsonClient(bad); } catch { threw = true; }
    assert(threw, "invalid JSON must throw");
    assert(fs.readFileSync(bad, "utf8") === "{not json", "invalid JSON untouched");

    const good = path.join(DIR, "good.json");
    fs.writeFileSync(good, JSON.stringify({ mcpServers: { devjournal: { env: { MCP_TEST_FLAG: "1" }, disabled: true } } }));
    await configureJsonClient(good);
    const backups = fs.readdirSync(DIR).filter((f) => f.startsWith("good.json.bak-"));
    assert(backups.length === 1, "backup created");
    const cfg = JSON.parse(fs.readFileSync(good, "utf8"));
    assert(cfg.mcpServers.devjournal.args.includes(PINNED_PACKAGE), "pinned in config");
    assert(cfg.mcpServers.devjournal.env.MCP_TEST_FLAG === "1", "existing env preserved");
    assert(cfg.mcpServers.devjournal.disabled === true, "existing disabled flag preserved");
    assert((fs.statSync(good).mode & 0o777) === 0o600, "config is owner-only");
  });

  it("ui server requires token and binds localhost", async () => {
    const server = startUiServer(0, { token: "test-token-123" });
    await new Promise((r) => server.once("listening", r));
    const port = server.address().port;
    assert(server.address().address === "127.0.0.1", "localhost bind");
    const noAuth = await fetch(`http://127.0.0.1:${port}/api/stats`);
    assert(noAuth.status === 401, "401 without token");
    const ok = await fetch(`http://127.0.0.1:${port}/api/stats?token=test-token-123`);
    assert(ok.status === 200, "200 with token");
    const malformed = await new Promise((resolve, reject) => {
      const chunks = [];
      const sock = net.createConnection(port, "127.0.0.1");
      sock.once("connect", () => sock.write("GET /%zz HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"));
      sock.on("data", (chunk) => chunks.push(chunk));
      sock.once("error", reject);
      sock.once("close", () => resolve(Buffer.concat(chunks).toString("utf8")));
      setTimeout(() => { sock.destroy(); reject(new Error("malformed request timed out")); }, 3000);
    });
    assert(malformed.includes(" 401 "), "malformed URL receives a controlled 401");
    const after = await fetch(`http://127.0.0.1:${port}/api/stats?token=test-token-123`);
    assert(after.status === 200, "server survives malformed URL");
    await new Promise((r) => server.close(r));
  });

  it("compress reads journal.jsonl from project dir", async () => {
    const proj = path.join(DIR, "proj-x");
    fs.mkdirSync(proj, { recursive: true });
    fs.writeFileSync(path.join(proj, "journal.jsonl"),
      JSON.stringify({ ts: "2026-12-08T00:00:00Z", type: "decision", title: "Use Rust", body: "" }) + "\n");
    const res = await compressJournalEntries(proj, "proj-x", {});
    assert(res.entriesCount === 1, "one entry");
    assert(res.compressedText.includes("Use Rust"), "decision present");
  });
});

const { fail } = await run();
rmrf(DIR);
process.exit(fail > 0 ? 1 : 0);
