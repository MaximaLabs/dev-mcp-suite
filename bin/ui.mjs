#!/usr/bin/env node
import { pkgVersion } from "./_meta.mjs";
import { startUiServer } from "../lib/ui-server.js";

const args = process.argv.slice(2);
if (args.includes("--version") || args.includes("-v")) {
  console.log(pkgVersion());
} else if (args.includes("--help") || args.includes("-h")) {
  console.log(`mcp-ui (Dev MCP Suite) v${pkgVersion()}

Usage:
  mcp-ui            Start the storage dashboard (PORT defaults to 3333)
  mcp-ui --version  Print version
  mcp-ui --help     Show this help`);
} else {
  startUiServer(Number(process.env.PORT || 3333));
}
