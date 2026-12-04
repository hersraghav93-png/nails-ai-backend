"use strict";

const { fault } = require("./config.cjs");
const { readCapability } = require("./security.cjs");

const TOOLS = Object.freeze([
  { name: "catalogue_search", description: "Read current backend catalogue prices and availability. No shipping quote or coupon redemption.",
    inputSchema: { type: "object", properties: { query: { type: "string", maxLength: 100 } }, additionalProperties: false } },
  { name: "product_quote", description: "Read a current product price. Checkout calculates the final payable total.",
    inputSchema: { type: "object", properties: { sku: { type: "string", pattern: "^[A-Z]{2,10}-[0-9]{2,8}$" },
      quantity: { type: "integer", minimum: 1, maximum: 10 } }, required: ["sku"], additionalProperties: false } },
  { name: "services_list", description: "Read current service/add-on prices; null means a human quote is required.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "booking_request_windows", description: "Read eligible appointment REQUEST windows. These are not confirmed slots or reservations.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "human_request", description: "Pause this conversation for a human. The AI cannot resume it.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
].map(t => ({ ...t, annotations: { readOnlyHint: t.name !== "human_request", destructiveHint: false, idempotentHint: true, openWorldHint: false } })));

function validateArgs(name, args) {
  const tool = TOOLS.find(t => t.name === name);
  if (!tool) throw fault("TOOL_NOT_ALLOWED", 403);
  if (!args || Array.isArray(args) || typeof args !== "object" ||
      Object.keys(args).some(key => !Object.hasOwn(tool.inputSchema.properties, key))) throw fault("INVALID_TOOL_ARGUMENTS");
  if (name === "catalogue_search" && args.query !== undefined && (typeof args.query !== "string" || args.query.length > 100)) throw fault("INVALID_TOOL_ARGUMENTS");
  if (name === "product_quote" && (typeof args.sku !== "string" || !/^[A-Z]{2,10}-\d{2,8}$/.test(args.sku) ||
      (args.quantity !== undefined && (!Number.isInteger(args.quantity) || args.quantity < 1 || args.quantity > 10)))) throw fault("INVALID_TOOL_ARGUMENTS");
}
async function getJson(config, endpoint, fetcher = fetch) {
  // Fixed GET paths only; never accepts a model-supplied URL, headers, SQL or method.
  if (!["/api/products/publication", "/api/services"].includes(endpoint)) throw fault("ENDPOINT_NOT_ALLOWED", 403);
  const response = await fetcher(config.backendOrigin + endpoint, {
    method: "GET", redirect: "error", signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" },
  });
  if (!response.ok) throw fault("BACKEND_UNAVAILABLE", 503);
  const reader = response.body.getReader();
  const chunks = []; let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.length;
      if (length > 1024 * 1024) throw fault("BACKEND_RESPONSE_TOO_LARGE", 503);
      chunks.push(Buffer.from(part.value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(() => {}); }
}
function money(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) throw fault("INVALID_BACKEND_FACTS", 503);
  return value;
}
function product(p) {
  if (!p || typeof p.sku !== "string" || !/^[A-Z]{2,10}-\d{2,8}$/.test(p.sku) || typeof p.name !== "string" ||
      typeof p.isAvailable !== "boolean" || typeof p.isPromoApplied !== "boolean" || !/^[a-z0-9-]+$/.test(p.slug)) throw fault("INVALID_BACKEND_FACTS", 503);
  return { sku: p.sku, name: p.name, basePrice: money(p.basePrice), effectivePrice: money(p.effectivePrice),
    isAvailable: p.isAvailable, isPromoApplied: p.isPromoApplied, promoName: p.isPromoApplied ? p.promoName : null,
    url: `https://nailsbydivya.store/products/${p.slug}/` };
}
class Broker {
  constructor(store, config, fetcher = fetch) { this.store = store; this.config = config; this.fetcher = fetcher; }
  async call(token, name, args = {}) {
    validateArgs(name, args);
    const claims = readCapability(this.config, token);
    await this.store.tx(async db => {
      await this.store.authorize(db, claims);
      await this.store.quota(db, "tool:" + claims.c, 20);
      await this.store.audit(db, "TOOL_AUTHORIZED", "tool", claims.c, claims.e);
    });
    if (name === "human_request") return this.store.tx(async db => {
      await this.store.authorize(db, claims);
      await db.query("UPDATE nbd_ai.conversations SET state='human',version=version+1 WHERE id=$1", [claims.c]);
      await this.store.audit(db, "HUMAN_TAKEOVER", "tool", claims.c, claims.e);
      return { status: "human_requested", automationPaused: true };
    });
    let result;
    if (name === "catalogue_search" || name === "product_quote") {
      const data = await getJson(this.config, "/api/products/publication", this.fetcher);
      if (data.currency !== "INR" || !Array.isArray(data.products) || !/^[a-f0-9]{64}$/.test(data.revision) ||
          !Number.isFinite(Date.parse(data.verifiedAt)) || Math.abs(Date.now() - Date.parse(data.verifiedAt)) > 300000) throw fault("INVALID_BACKEND_FACTS", 503);
      const products = data.products.map(product);
      if (name === "catalogue_search") {
        const query = (args.query || "").toLowerCase();
        result = { products: products.filter(p => `${p.sku} ${p.name}`.toLowerCase().includes(query)).slice(0, 20) };
      } else {
        const found = products.find(p => p.sku === args.sku);
        if (!found) throw fault("PRODUCT_NOT_FOUND", 404);
        const quantity = args.quantity || 1;
        result = { product: found, quantity, productTotal: Math.round(found.effectivePrice * 100) * quantity / 100,
          shippingFee: null, shippingStatus: "checkout_required", couponStatus: "not_supported_by_checkout",
          finalPayableTotal: null, purchaseAllowed: found.isAvailable };
      }
      result = { ...result, currency: data.currency, revision: data.revision, verifiedAt: data.verifiedAt, source: "backend_publication" };
    } else {
      const data = await getJson(this.config, "/api/services", this.fetcher);
      if (!Array.isArray(data.services) || !data.schedule || data.schedule.timeZone !== "Asia/Kolkata" || !Array.isArray(data.schedule.requestWindows)) throw fault("INVALID_BACKEND_FACTS", 503);
      if (name === "services_list") {
        const services = data.services.map(s => {
          if (!s || typeof s.id !== "string" || typeof s.name !== "string" || !Array.isArray(s.addons)) throw fault("INVALID_BACKEND_FACTS", 503);
          return { id: s.id, name: s.name, effectivePrice: s.effectivePrice === null ? null : money(s.effectivePrice),
            isCustomQuote: s.effectivePrice === null,
            addons: s.addons.map(a => ({ id: a.id, name: a.name, price: a.price === null ? null : money(a.price) })) };
        });
        result = { services, currency: "INR", source: "backend_services" };
      } else result = { schedule: data.schedule, kind: "request_windows_only", confirmedAvailability: null,
        requiresHumanConfirmation: true, source: "backend_services" };
    }
    // Recheck after I/O. A concurrent STOP, takeover, expired lease or revoked consent wins.
    await this.store.tx(async db => {
      await this.store.authorize(db, claims);
      await this.store.audit(db, "TOOL_COMPLETED", "tool", claims.c, claims.e);
    });
    return result;
  }
}
module.exports = { TOOLS, Broker, getJson, validateArgs };
