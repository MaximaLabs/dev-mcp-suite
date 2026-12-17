/**
 * Built-in Web GUI Dashboard Server for Dev MCP Suite.
 * Zero external dependencies. Serves a glassmorphic dashboard on http://localhost:3333
 */

import http from "http";
import { computeStats, DEFAULT_STATS_ROOT, resolveStatsRoot } from "./stats.js";

const DEFAULT_PORT = 3333;

function renderHtml(root) {
  const storageLabel = root === DEFAULT_STATS_ROOT ? "~/.ai-shared-memory" : "custom directory";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Dev MCP Suite — Peak Dashboard</title>
  <style>
    :root {
      --bg: #0d1117;
      --card-bg: rgba(22, 27, 34, 0.75);
      --accent: #58a6ff;
      --text: #c9d1d9;
      --border: rgba(48, 54, 61, 0.8);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { background: var(--bg); color: var(--text); padding: 20px; }
    header { display: flex; justify-content: space-between; align-items: center; padding-bottom: 20px; border-bottom: 1px solid var(--border); }
    h1 { color: #fff; font-size: 22px; display: flex; align-items: center; gap: 10px; }
    .grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 20px; margin-top: 20px; }
    .card { background: var(--card-bg); border: 1px solid var(--border); border-radius: 12px; padding: 20px; backdrop-filter: blur(10px); }
    .card h2 { font-size: 16px; color: var(--accent); margin-bottom: 15px; }
    canvas { width: 100%; height: 350px; background: #010409; border-radius: 8px; border: 1px solid var(--border); }
    ul { list-style: none; }
    li { padding: 8px 0; border-bottom: 1px solid rgba(255,255,255,0.05); font-size: 13px; }
    @media (max-width: 720px) {
      header { flex-direction: column; align-items: flex-start; gap: 8px; }
      .grid { grid-template-columns: minmax(0, 1fr); }
    }
  </style>
</head>
<body>
  <header>
    <h1>Dev MCP Suite</h1>
    <div>Local Storage: <code>${storageLabel}</code></div>
  </header>

  <div class="grid">
    <div class="card">
      <h2>Knowledge Graph Preview</h2>
      <canvas id="graphCanvas"></canvas>
    </div>
    <div class="card">
      <h2>Storage Stats</h2>
      <div id="statsBox" role="status">
        <p id="statsMessage">Loading stats...</p>
        <ul id="statsList" hidden>
          <li><strong>Total Vault Notes:</strong> <span id="notes"></span></li>
          <li><strong>Journal Projects:</strong> <span id="journalProjects"></span></li>
          <li><strong>Checkpoints:</strong> <span id="checkpoints"></span></li>
        </ul>
      </div>
    </div>
  </div>

  <script>
    const canvas = document.getElementById('graphCanvas');
    const ctx = canvas.getContext('2d');
    canvas.width = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;

    // Keep the full label inside the canvas, including on the first frame.
    const nodeCount = 12;
    const inset = 10;
    ctx.font = '10px sans-serif';
    const labelWidth = Math.ceil(ctx.measureText('Note-' + nodeCount).width);
    const maxX = canvas.width - inset - labelWidth - 2;
    const maxY = canvas.height - inset;
    const nodes = Array.from({length: nodeCount}, (_, i) => ({
      x: inset + Math.random() * (maxX - inset),
      y: inset + Math.random() * (maxY - inset),
      vx: (Math.random() - 0.5) * 0.8,
      vy: (Math.random() - 0.5) * 0.8,
      name: \`Note-\${i+1}\`
    }));

    function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      
      // Draw edges
      ctx.strokeStyle = 'rgba(88, 166, 255, 0.15)';
      ctx.lineWidth = 1;
      for(let i=0; i<nodes.length; i++) {
        for(let j=i+1; j<nodes.length; j++) {
          ctx.beginPath();
          ctx.moveTo(nodes[i].x, nodes[i].y);
          ctx.lineTo(nodes[j].x, nodes[j].y);
          ctx.stroke();
        }
      }

      // Draw nodes
      nodes.forEach(n => {
        if (n.x + n.vx < inset || n.x + n.vx > maxX) n.vx *= -1;
        if (n.y + n.vy < inset || n.y + n.vy > maxY) n.vy *= -1;
        n.x += n.vx;
        n.y += n.vy;

        ctx.fillStyle = '#58a6ff';
        ctx.beginPath();
        ctx.arc(n.x, n.y, 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#8b949e';
        ctx.fillText(n.name, n.x + inset, n.y + 3);
      });

      requestAnimationFrame(draw);
    }
    draw();
  </script>

  <script id="storage-stats">
    async function loadStats() {
      const message = document.getElementById('statsMessage');
      try {
        const response = await fetch('/api/stats');
        if (!response.ok) throw new Error('Stats request failed');
        const { totals } = await response.json();
        for (const field of ['notes', 'journalProjects', 'checkpoints']) {
          const value = totals[field];
          if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid count');
          document.getElementById(field).textContent = String(value);
        }
        message.hidden = true;
        document.getElementById('statsList').hidden = false;
      } catch {
        message.textContent = 'Storage stats unavailable.';
      }
    }
    loadStats();
  </script>
</body>
</html>`;
}

export function startUiServer(port = DEFAULT_PORT) {
  const root = resolveStatsRoot();
  const server = http.createServer(async (req, res) => {
    if (req.url === "/" || req.url === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(renderHtml(root));

    } else if (req.url === "/api/stats") {
      const stats = computeStats({ root });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(stats));

    } else {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    }
  });

  server.listen(port, () => {
    console.log(`\n🚀 [Dev MCP Suite UI] Web Dashboard running on http://localhost:${port}\n`);
  });

  return server;
}
