// Both protocol eras end to end over the shipped stdio entry point (#739): a 2026-07-28 client
// negotiates via server/discover, a 2025 client via initialize, and the wire rewrites apply on both.

import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const tsx = createRequire(import.meta.url).resolve("tsx");
const entry = fileURLToPath(new URL("../src/run-stdio.ts", import.meta.url));

/** Connect a client to a fresh server process; unreachable Content Server + :memory: index. */
async function connect(pin: boolean): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", tsx, entry],
    env: { ...process.env, CALIBRE_MCP_SERVER_URL: "http://127.0.0.1:9", CALIBRE_MCP_INDEX_DIR: ":memory:" },
    stderr: "ignore",
  });
  const client = new Client(
    { name: "era-test", version: "0" },
    pin ? { versionNegotiation: { mode: { pin: "2026-07-28" } } } : {},
  );
  await client.connect(transport);
  return client;
}

describe.each([
  { era: "modern", pin: true, version: "2026-07-28" },
  { era: "legacy", pin: false, version: "2025-11-25" },
])("stdio entry point on the $era era", ({ pin, version }) => {
  it("should_negotiate_the_era_and_serve_tools_list_and_tools_call", async () => {
    const client = await connect(pin);
    try {
      const tools = await client.listTools();
      const ping = await client.callTool({ name: "calibre_ping", arguments: {} });
      expect({
        negotiated: client.getNegotiatedProtocolVersion(),
        discovered: client.getDiscoverResult()?.supportedVersions,
        inputDialects: [...new Set(tools.tools.map((t) => t.inputSchema.$schema))],
        pingAnswered: Array.isArray(ping.content) && ping.content.length > 0,
      }).toEqual({
        negotiated: version,
        discovered: pin ? ["2026-07-28"] : undefined,
        inputDialects: ["http://json-schema.org/draft-07/schema#"],
        pingAnswered: true,
      });
    } finally {
      await client.close();
    }
  }, 30_000);
});
