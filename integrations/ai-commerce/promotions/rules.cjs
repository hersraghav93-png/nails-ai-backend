"use strict";
const crypto = require("node:crypto");
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SKU = /^[A-Z]{2,10}-\d{2,8}$/;
const fail = (code, statusCode = 422) => Object.assign(new Error(code), { code, statusCode });
const sha = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function coupon(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{3,32}$/.test(value)) throw fail("INVALID_COUPON");
  return value.toUpperCase();
}
function list(value, pattern, max = 100) { return Array.isArray(value) && value.length <= max && new Set(value).size === value.length && value.every(v => typeof v === "string" && pattern.test(v)); }
function validateRule(value) {
  const r = structuredClone(value);
  if (!r || typeof r !== "object" || Array.isArray(r)) throw fail("INVALID_PROMOTION_RULE");
  const keys = ["name", "kind", "basisPoints", "coupon", "customerEligibility", "qualifyingOrders", "allowGuest", "startsAt", "endsAt", "maxTotalUses", "maxUsesPerCustomer", "productScope", "eligibleSkus", "eligibleCategories", "excludedSkus", "existingOfferPolicy", "stacking", "stackOrder", "allowedWith", "excludedWith", "exclusiveGroup", "shippingTreatment", "rounding", "freeSelection", "grouping", "repeat"];
  if (Object.keys(r).some(k => !keys.includes(k)) || typeof r.name !== "string" || !r.name.trim() || r.name.length > 100 || !["percentage", "buy_two_get_one"].includes(r.kind)) throw fail("INVALID_PROMOTION_RULE");
  for (const key of ["customerEligibility", "qualifyingOrders", "allowGuest", "startsAt", "endsAt", "maxTotalUses", "maxUsesPerCustomer", "productScope", "eligibleSkus", "eligibleCategories", "excludedSkus", "existingOfferPolicy", "stacking", "stackOrder", "allowedWith", "excludedWith", "exclusiveGroup", "shippingTreatment", "rounding"])
    if (!Object.hasOwn(r, key)) throw fail("BUSINESS_POLICY_REQUIRED");
  if (!["any", "first_order", "returning"].includes(r.customerEligibility) || !["non_cancelled", "paid_non_refunded", "delivered"].includes(r.qualifyingOrders) || typeof r.allowGuest !== "boolean") throw fail("CUSTOMER_ELIGIBILITY_POLICY_REQUIRED");
  if (r.allowGuest && (r.customerEligibility !== "any" || r.maxUsesPerCustomer !== null)) throw fail("VERIFIED_CUSTOMER_REQUIRED_FOR_LIMITS");
  for (const key of ["maxTotalUses", "maxUsesPerCustomer"]) if (r[key] !== null && (!Number.isSafeInteger(r[key]) || r[key] < 1 || r[key] > 1000000)) throw fail("INVALID_REDEMPTION_LIMIT");
  const starts = Date.parse(r.startsAt), ends = r.endsAt === null ? null : Date.parse(r.endsAt);
  if (typeof r.startsAt !== "string" || !Number.isFinite(starts) || (r.endsAt !== null && (typeof r.endsAt !== "string" || !Number.isFinite(ends) || ends <= starts))) throw fail("INVALID_VALIDITY_PERIOD");
  if (!["all_public", "selected"].includes(r.productScope) || !list(r.eligibleSkus, SKU) || !list(r.eligibleCategories, /^[a-zA-Z0-9_-]{1,50}$/) || !list(r.excludedSkus, SKU)) throw fail("INVALID_PRODUCT_ELIGIBILITY");
  if (r.productScope === "selected" && !r.eligibleSkus.length && !r.eligibleCategories.length) throw fail("PRODUCT_ELIGIBILITY_REQUIRED");
  if (r.productScope === "all_public" && (r.eligibleSkus.length || r.eligibleCategories.length)) throw fail("AMBIGUOUS_PRODUCT_ELIGIBILITY");
  if (!["exclude_discounted", "stack_on_effective", "replace_existing"].includes(r.existingOfferPolicy)) throw fail("EXISTING_OFFER_POLICY_REQUIRED");
  if (!["exclusive", "stack"].includes(r.stacking) || !Number.isSafeInteger(r.stackOrder) || r.stackOrder < 0 || r.stackOrder > 1000 || !list(r.allowedWith, UUID) || !list(r.excludedWith, UUID) ||
      (r.exclusiveGroup !== null && (typeof r.exclusiveGroup !== "string" || !/^[\w-]{1,50}$/.test(r.exclusiveGroup)))) throw fail("STACKING_POLICY_REQUIRED");
  if (!["exclude", "percentage_confirmed_only"].includes(r.shippingTreatment)) throw fail("SHIPPING_POLICY_REQUIRED");
  if (r.rounding !== "floor_discount_per_unit") throw fail("ROUNDING_POLICY_REQUIRED");
  r.coupon = r.coupon == null ? null : coupon(r.coupon);
  if (r.kind === "percentage") {
    if (!Number.isInteger(r.basisPoints) || r.basisPoints < 1 || r.basisPoints > 10000 || ["freeSelection", "grouping", "repeat"].some(k => Object.hasOwn(r, k))) throw fail("INVALID_PERCENTAGE_RULE");
  } else {
    if (Object.hasOwn(r, "basisPoints") || !["cheapest_eligible_units", "most_expensive_eligible_units", "explicit_units"].includes(r.freeSelection) || !["across_eligible_products", "same_sku"].includes(r.grouping) || typeof r.repeat !== "boolean" || r.shippingTreatment !== "exclude") throw fail("COMPLIMENTARY_ITEM_POLICY_REQUIRED");
  }
  return Object.freeze(r);
}
function applicable(rule, product) {
  if (!product || product.is_archived || !product.is_available || ["PAR-009", "CAS-004"].includes(product.sku) || rule.excludedSkus.includes(product.sku)) return false;
  if (rule.existingOfferPolicy === "exclude_discounted" && product.automaticDiscountCents > 0) return false;
  return rule.productScope === "all_public" || rule.eligibleSkus.includes(product.sku) || rule.eligibleCategories.includes(product.category_id);
}
function assertCombinable(rules) {
  for (let i = 0; i < rules.length; i++) for (let j = i + 1; j < rules.length; j++) {
    const a = rules[i], b = rules[j];
    if (a.definition.stacking !== "stack" || b.definition.stacking !== "stack" || !a.definition.allowedWith.includes(b.id) || !b.definition.allowedWith.includes(a.id) ||
        a.definition.excludedWith.includes(b.id) || b.definition.excludedWith.includes(a.id) || (a.definition.exclusiveGroup && a.definition.exclusiveGroup === b.definition.exclusiveGroup)) throw fail("PROMOTIONS_CANNOT_STACK");
    if (a.definition.stackOrder === b.definition.stackOrder) throw fail("EXPLICIT_STACK_ORDER_REQUIRED");
    if (a.definition.existingOfferPolicy === "replace_existing" || b.definition.existingOfferPolicy === "replace_existing") throw fail("REPLACEMENT_STACKING_NOT_SUPPORTED");
  }
}
module.exports = { UUID, SKU, fail, sha, coupon, validateRule, applicable, assertCombinable };
