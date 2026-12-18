import { readFileSync } from "node:fs";
import http from "node:http";
import crypto from "node:crypto";
import { computeStorageSummary, resolveStatsRoot } from "./stats.js";

const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/dashboard.css", ["dashboard.css", "text/css"]],
  ["/dashboard.js", ["dashboard.js", "text/javascript"]],
]);

function loadDashboard() {
  const files = new Map();
  for (const [route, [name, type]] of assets) {
    const content = readFileSync(new URL(`./dashboard/${name}`, import.meta.url));
    files.set(route, { content, type });
  }
  return files;
}

export function startUiServer(port = 3333, options = {}) {
  const token = options.token || process.env.MCP_UI_TOKEN || crypto.randomBytes(24).toString("hex");
  const host = options.host || "127.0.0.1";
  const authorized = (req) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const given = url.searchParams.get("token") || req.headers["x-mcp-ui-token"] ||
        String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const a = Buffer.from(String(given));
      const b = Buffer.from(token);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  };
  const root = resolveStatsRoot();
  const pages = loadDashboard();
  const server = http.createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (!authorized(req)) {
      res.writeHead(401, { "Content-Type": "text/plain" });
      res.end("Unauthorized");
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      res.end();
      return;
    }

    const route = req.url.split("?")[0];
    if (route === "/api/stats") {
      res.setHeader("Content-Type", "application/json");
      try {
        res.end(JSON.stringify(computeStorageSummary(root)));
      } catch {
        res.statusCode = 503;
        res.end(JSON.stringify({ error: "Storage stats unavailable" }));
      }
      return;
    }

    const page = pages.get(route === "/index.html" ? "/" : route);
    if (!page) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }
    res.writeHead(200, { "Content-Type": page.type + "; charset=utf-8" });
    res.end(page.content);
  });

  server.listen(port, host, () => {
    console.log(`Dev MCP Suite dashboard: http://${host}:${server.address().port}/?token=${token}`);
  });
  server.mcpUiToken = token;
  return server;
}