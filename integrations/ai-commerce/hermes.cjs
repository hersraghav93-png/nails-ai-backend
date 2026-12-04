"use strict";

const { loopbackUrl, fault } = require("./config.cjs");
const { TOOLS } = require("./tools.cjs");
const EXPECTED_TOOLS = Object.freeze(TOOLS.map(t => "mcp__nbd__" + t.name).sort());

function assertRestrictedToolsets(inventory) {
  if (inventory?.object !== "list" || inventory.platform !== "api_server" || !Array.isArray(inventory.data) || !inventory.data.length) throw fault("HERMES_TOOL_INVENTORY_REQUIRED", 403);
  const active = inventory.data.filter(t => t.enabled === true);
  if (active.some(t => !Array.isArray(t.tools) || t.configured !== true)) throw fault("HERMES_TOOL_INVENTORY_INVALID", 403);
  const names = [...new Set(active.flatMap(t => t.tools))].sort();
  if (JSON.stringify(names) !== JSON.stringify(EXPECTED_TOOLS)) throw fault("HERMES_TOOL_SURFACE_REJECTED", 403);
  return { status: "tool_inventory_verified", tools: names, inference: "disabled" };
}
async function inspectRestrictedHermes({ origin, apiKey, fetcher = fetch }) {
  const base = loopbackUrl(origin);
  if (typeof apiKey !== "string" || apiKey.length < 32) throw fault("HERMES_LOCAL_KEY_REQUIRED");
  const response = await fetcher(base + "/v1/toolsets", { method: "GET", redirect: "error",
    headers: { Authorization: "Bearer " + apiKey }, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw fault("HERMES_PREFLIGHT_FAILED", 503);
  const body = await response.json();
  return assertRestrictedToolsets(body);
}
function inference() {
  // Cannot be enabled by an environment variable. Later work must implement and approve budget reservations,
  // per-conversation execution isolation, structured output verification and egress controls first.
  throw fault("PHASE1_INFERENCE_DISABLED", 403);
}
module.exports = { EXPECTED_TOOLS, assertRestrictedToolsets, inspectRestrictedHermes, inference };
