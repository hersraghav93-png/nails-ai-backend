"use strict";

// Minimal stdio MCP transport. It has only a short-lived job capability, no backend signing key,
// Meta token, Resend token, database connection, filesystem tool, or administrative tool.
const readline = require("node:readline");
const { loopbackUrl } = require("./config.cjs");
const { TOOLS, validateArgs } = require("./tools.cjs");

async function serve({ input = process.stdin, output = process.stdout, env = process.env, fetcher = fetch } = {}) {
  const origin = loopbackUrl(env.NBD_AI_BROKER_ORIGIN || "http://127.0.0.1:8848");
  const capability = env.NBD_AI_TOOL_CAPABILITY;
  if (!capability || capability.length > 2048) throw new Error("JOB_CAPABILITY_REQUIRED");
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const write = value => output.write(JSON.stringify(value) + "\n");
  for await (const line of lines) {
    if (Buffer.byteLength(line) > 32768) { write({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "REQUEST_TOO_LARGE" } }); continue; }
    let request;
    try { request = JSON.parse(line); } catch { write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "INVALID_JSON" } }); continue; }
    if (!request || request.jsonrpc !== "2.0" || typeof request.method !== "string") { write({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "INVALID_REQUEST" } }); continue; }
    if (request.id === undefined) continue;
    try {
      let result;
      if (request.method === "initialize") {
        const protocolVersion = request.params?.protocolVersion;
        if (!["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(protocolVersion)) throw new Error("UNSUPPORTED_PROTOCOL");
        result = { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "nbd-commerce-dry-run", version: "0.1.0" } };
      } else if (request.method === "ping") result = {};
      else if (request.method === "tools/list") result = { tools: TOOLS };
      else if (request.method === "tools/call") {
        validateArgs(request.params?.name, request.params?.arguments || {});
        const response = await fetcher(origin + "/tools/call", { method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + capability },
          body: JSON.stringify({ name: request.params.name, arguments: request.params.arguments || {} }) });
        if (!response.ok) throw new Error("TOOL_REQUEST_REJECTED");
        result = { content: [{ type: "text", text: JSON.stringify((await response.json()).result) }], isError: false };
      } else { write({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "METHOD_NOT_FOUND" } }); continue; }
      write({ jsonrpc: "2.0", id: request.id, result });
    } catch { write({ jsonrpc: "2.0", id: request.id, error: { code: -32000, message: "REQUEST_REJECTED" } }); }
  }
}
if (require.main === module) serve().catch(() => { process.stderr.write("NBD_MCP_BRIDGE_STOPPED\n"); process.exitCode = 1; });
module.exports = { serve };
