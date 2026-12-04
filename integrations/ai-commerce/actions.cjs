"use strict";

const crypto = require("node:crypto");
const { fault } = require("./config.cjs");
const TYPES = ["catalogue", "product", "services", "booking_windows", "coupon_policy", "human"];
const rendered = new WeakMap();
const ACTION_SCHEMA = Object.freeze({ type: "object", properties: {
  type: { type: "string", enum: TYPES }, sku: { type: "string" }, quantity: { type: "integer", minimum: 1, maximum: 10 },
}, required: ["type", "sku", "quantity"], additionalProperties: false });
function validateAction(value) {
  if (!value || Array.isArray(value) || typeof value !== "object" || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(["quantity", "sku", "type"]) ||
      !TYPES.includes(value.type) || !Number.isInteger(value.quantity) || value.quantity < 1 || value.quantity > 10 || typeof value.sku !== "string" ||
      (value.type === "product" ? !/^[A-Z]{2,10}-\d{2,8}$/.test(value.sku) : value.sku !== "" || value.quantity !== 1)) throw fault("MODEL_ACTION_REJECTED", 422);
  return Object.freeze({ type: value.type, sku: value.sku, quantity: value.quantity });
}
function text(value) {
  // Names are data, not a place to smuggle offers, numbers, links or control text into the renderer.
  if (typeof value !== "string" || value.length > 100 || /[\r\n₹$%<>]|https?:|free|discount|coupon|offer/i.test(value)) throw fault("UNSAFE_COMMERCIAL_LABEL", 503);
  return value.trim();
}
function amount(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) throw fault("INVALID_BACKEND_FACTS", 503);
  return "₹" + value.toFixed(2);
}
async function ground(action, broker, token) {
  validateAction(action);
  let facts = null, body, claims = [];
  if (action.type === "human") {
    await broker.call(token, "human_request", {});
    body = "I’ve paused automated replies so Divya or her team can help.";
  } else if (action.type === "coupon_policy") {
    // No claim of an active offer. Any offer amounts must come from a product/service fact below.
    body = "Checkout currently applies eligible catalogue pricing automatically. Coupon redemption is not supported. Divya can help with offer questions.";
  } else if (action.type === "product") {
    facts = await broker.call(token, "product_quote", { sku: action.sku, quantity: action.quantity });
    const p = facts.product;
    body = `${text(p.name)} (${p.sku}): ${amount(p.effectivePrice)} per set. ${p.isAvailable ? "Available to order." : "Currently unavailable."}`;
    claims = [{ kind: "unit_price", value: p.effectivePrice, sku: p.sku }, { kind: "availability", value: p.isAvailable, sku: p.sku }];
    if (p.isPromoApplied && p.effectivePrice < p.basePrice) {
      body += ` Regular price ${amount(p.basePrice)}; current catalogue saving ${amount(Math.round((p.basePrice - p.effectivePrice) * 100) / 100)} per set.`;
      claims.push({ kind: "regular_price", value: p.basePrice, sku: p.sku });
    }
    body += ` For ${action.quantity} set(s), the product total is ${amount(facts.productTotal)}. Shipping and the final payable total are confirmed in checkout. ${p.url}`;
    claims.push({ kind: "product_total", value: facts.productTotal, sku: p.sku });
  } else if (action.type === "catalogue") {
    facts = await broker.call(token, "catalogue_search", {});
    body = facts.products.slice(0, 6).map(p => {
      claims.push({ kind: "unit_price", value: p.effectivePrice, sku: p.sku }, { kind: "availability", value: p.isAvailable, sku: p.sku });
      return `${text(p.name)} (${p.sku}): ${amount(p.effectivePrice)}${p.isAvailable ? "" : " — unavailable"}`;
    }).join("\n") || "The catalogue is unavailable right now. Divya can help.";
    body += "\nShipping and the final total are confirmed in checkout.";
  } else if (action.type === "services") {
    facts = await broker.call(token, "services_list", {});
    body = facts.services.map(s => { if (s.effectivePrice !== null) claims.push({ kind: "service_price", id: s.id, value: s.effectivePrice });
      return `${text(s.name)}: ${s.effectivePrice === null ? "Divya will provide a custom quote" : "from " + amount(s.effectivePrice)}`; }).join("\n");
    body += "\nAppointments require confirmation from Divya or her team.";
  } else {
    facts = await broker.call(token, "booking_request_windows", {});
    const schedule = facts.schedule;
    if (!schedule.requestWindows.every(x => typeof x === "string" && /^[0-9: APMapm-]{1,40}$/.test(x))) throw fault("INVALID_BACKEND_FACTS", 503);
    body = `The current Delhi appointment request windows are ${schedule.requestWindows.join(" or ")}. These are requests, subject to confirmation by Divya or her team.`;
  }
  const result = { disclosure: "I’m Divv, Nails by Divya’s AI assistant. You can ask for a human at any time.", body, claims,
    action, facts, reviewed: false, sendAllowed: false, rendererVersion: 1 };
  result.digest = crypto.createHash("sha256").update(JSON.stringify(result)).digest("hex");
  rendered.set(result, performance.now());
  for (const claim of result.claims) Object.freeze(claim);
  Object.freeze(result.claims); Object.freeze(result);
  return result;
}
function isGrounded(value, notBefore = -Infinity) { return Boolean(value && rendered.has(value) && rendered.get(value) >= notBefore); }
async function validateGrounded(candidate, broker, token) {
  if (!candidate || candidate.rendererVersion !== 1) throw fault("UNVALIDATED_RESPONSE", 422);
  const fresh = await ground(candidate.action, broker, token);
  // Compare fresh deterministic content/claims. Revision/timestamp can change without changing commercial facts.
  if (candidate.body !== fresh.body || candidate.disclosure !== fresh.disclosure || JSON.stringify(candidate.claims) !== JSON.stringify(fresh.claims)) throw fault("COMMERCIAL_CLAIMS_CHANGED", 409);
  return fresh;
}
module.exports = { ACTION_SCHEMA, validateAction, ground, validateGrounded, isGrounded };
