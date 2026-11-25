#!/usr/bin/env node
// Transport entry point. Wires the McpServer to stdio and connects. Thin by
// design (DESIGN §7): all server logic lives in server.ts; this file only
// owns the transport so an HTTP transport could be added without touching it.

import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import { buildServer } from "./server.js";
import { loadRuntimeConfig } from "./runtime-config.js";
import { log } from "./logging.js";
import { createShutdown, installShutdownHandlers } from "./shutdown.js";
import { installWireCompat } from "./wire-compat.js";
import { VERSION } from "./version.js";

// Process-level safety net (issue #73). On Node >=15 a single unhandled rejection kills
// the process — the client then sees only a generic "Tool execution failed" with zero
// detail. A stray rejection is a missed handler, not corrupt state: log it loudly and
// keep serving. A sync uncaught exception may leave arbitrary state behind, so log the
// stack (stderr is captured in the client's MCP logs) and exit — named, not silent.
process.on("unhandledRejection", (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  log.error("unhandled rejection (surviving; report at github.com/caelum29/calibre-mcp)", {
    name: err.name,
    msg: err.message,
    stack: err.stack,
  });
});
process.on("uncaughtException", (err) => {
  log.error("uncaught exception — exiting", {
    name: err.name,
    msg: err.message,
    stack: err.stack,
  });
  process.exit(1);
});

async function main(): Promise<void> {
  // File sink is configured here, not in buildServer, so in-process test servers never write logs.
  const config = loadRuntimeConfig();
  log.configure({ level: config.logLevel, dir: config.logDir });
  // Client-compat rewrite of outgoing tools/list results (wire-compat.ts) — the same one the
  // tool-catalog generator applies, so docs/tool-catalog.json matches the wire.
  const transport = installWireCompat(new StdioServerTransport());
  // SPIKE #739: serveStdio owns the era decision (server/discover vs initialize). A plain
  // connect() leaves the instance on the legacy codec, which answers server/discover -32601
  // even with a modern revision in supportedProtocolVersions. The factory can run twice per
  // connection (discarded probe instance, then the pinned one) — boot probes only once.
  let built = 0;
  const handle = serveStdio(
    ({ era }) => {
      built += 1;
      log.info("server instance", { era, n: built });
      return buildServer({ config, probes: built === 1 });
    },
    { transport, onerror: (err) => log.warn("serveStdio error", { msg: err.message }) },
  );
  // Exit with the client: stdin EOF/close or SIGINT/SIGTERM kills any running calibredb /
  // ebook-convert process groups, closes the server and exits 0 (idempotent).
  installShutdownHandlers(createShutdown({ close: () => handle.close(), exit: (code) => process.exit(code) }));
  // Banner to stderr only — stdout carries the JSON-RPC stream.
  log.info("calibre-mcp listening on stdio", { version: VERSION, node: process.version, logFile: log.currentFile() });
}

main().catch((err: unknown) => {
  log.error("fatal", err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
});
