import { readFileSync } from "node:fs";
import http from "node:http";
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

export function startUiServer(port = 3333) {
  const root = resolveStatsRoot();
  const pages = loadDashboard();
  const server = http.createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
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

  server.listen(port, "127.0.0.1", () => {
    console.log(`Dev MCP Suite dashboard: http://127.0.0.1:${server.address().port}`);
  });
  return server;
}
