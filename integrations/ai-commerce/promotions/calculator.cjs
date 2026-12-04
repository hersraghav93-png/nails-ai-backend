"use strict";
const { calculateItemPricing } = require("../../../src/services/pricingEngine");
const { fail, sha, validateRule, applicable, assertCombinable } = require("./rules.cjs");

function cents(value) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < 0 || !Number.isSafeInteger(Math.round(number * 100)) || Math.abs(number * 100 - Math.round(number * 100)) > 1e-6) throw fail("INVALID_SERVER_PRICE");
  return Math.round(number * 100);
}
function calculate({ lines, rules = [], shipping, freeUnits = {}, sourceRevision }) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100 || !shipping || !Number.isSafeInteger(shipping.cents) || shipping.cents < 0 || !["confirmation_required", "confirmed"].includes(shipping.status)) throw fail("INVALID_SERVER_QUOTE");
  const priced = lines.map(line => {
    if (!line.is_available || line.is_archived || ["PAR-009", "CAS-004"].includes(line.sku)) throw fail("PRODUCT_UNAVAILABLE");
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 10) throw fail("INVALID_QUANTITY");
    const old = calculateItemPricing(line, line.quantity), baseline = cents(old.unitPrice), regular = cents(old.basePrice);
    return { ...line, regularUnitCents: regular, baselineUnitCents: baseline, automaticDiscountCents: regular - baseline };
  });
  const units = priced.flatMap(line => Array.from({ length: line.quantity }, (_, index) => ({ key: `${line.id}:${index}`, lineId: line.id, product: line, original: line.regularUnitCents, baseline: line.baselineUnitCents, current: line.baselineUnitCents })));
  if (units.length > 500) throw fail("CART_TOO_LARGE");
  const normalized = rules.map(row => ({ ...row, definition: validateRule(row.definition) })).sort((a,b) => a.definition.stackOrder-b.definition.stackOrder || a.id.localeCompare(b.id));
  if (!freeUnits || typeof freeUnits !== "object" || Array.isArray(freeUnits) || Object.keys(freeUnits).some(id => !normalized.some(r => r.id === id && r.definition.kind === "buy_two_get_one" && r.definition.freeSelection === "explicit_units"))) throw fail("CLIENT_FREE_ITEM_OVERRIDE_REJECTED");
  assertCombinable(normalized);
  let shippingCents = shipping.cents;
  const applied = [];
  for (const row of normalized) {
    const r = row.definition, eligible = units.filter(u => applicable(r, u.product));
    if (!eligible.length) throw fail("NO_ELIGIBLE_PRODUCTS");
    const beforeTotal = eligible.reduce((n,u) => n+u.current,0);
    if (r.existingOfferPolicy === "replace_existing") for (const unit of eligible) unit.current = unit.original;
    let discount = 0, shippingDiscount = 0, selected = [];
    if (r.kind === "percentage") {
      for (const unit of eligible) { const take = Math.floor(unit.current * r.basisPoints / 10000); unit.current -= take; discount += take; }
      if (r.shippingTreatment === "percentage_confirmed_only") {
        if (shipping.status !== "confirmed" || !shipping.evidenceDigest) throw fail("CONFIRMED_SHIPPING_REQUIRED");
        shippingDiscount = Math.floor(shippingCents * r.basisPoints / 10000); shippingCents -= shippingDiscount;
      }
    } else {
      const groups = r.grouping === "same_sku" ? [...new Set(eligible.map(u => u.product.sku))].map(sku => eligible.filter(u => u.product.sku === sku)) : [eligible];
      const requested = freeUnits[row.id];
      if (r.freeSelection !== "explicit_units" && requested !== undefined) throw fail("CLIENT_FREE_ITEM_OVERRIDE_REJECTED");
      if (r.freeSelection === "explicit_units" && (!Array.isArray(requested) || new Set(requested).size !== requested.length)) throw fail("COMPLIMENTARY_SELECTION_REQUIRED");
      for (const group of groups) {
        const count = r.repeat ? Math.floor(group.length / 3) : Math.min(1, Math.floor(group.length / 3));
        let chosen;
        if (r.freeSelection === "explicit_units") chosen = group.filter(u => requested.includes(u.key));
        else chosen = [...group].sort((a,b) => (r.freeSelection === "cheapest_eligible_units" ? a.current-b.current : b.current-a.current) || a.key.localeCompare(b.key)).slice(0, count);
        if (chosen.length !== count) throw fail("INVALID_COMPLIMENTARY_SELECTION");
        selected.push(...chosen);
      }
      if (!selected.length) throw fail("PROMOTION_QUANTITY_NOT_MET");
      if (r.freeSelection === "explicit_units" && (selected.length !== requested.length || requested.some(k => !selected.some(u => u.key === k)))) throw fail("INVALID_COMPLIMENTARY_SELECTION");
      for (const unit of selected) { discount += unit.current; unit.current = 0; }
    }
    // A new rule cannot accidentally increase the currently offered price.
    if (r.existingOfferPolicy === "replace_existing" && eligible.some(u => u.current > u.baseline)) throw fail("REPLACEMENT_WOULD_INCREASE_PRICE");
    discount = beforeTotal-eligible.reduce((n,u) => n+u.current,0);
    if (discount + shippingDiscount <= 0) throw fail("PROMOTION_HAS_NO_EFFECT");
    applied.push({ id: row.id, version: row.version, name: r.name, definitionDigest: sha(r), discountCents: discount, shippingDiscountCents: shippingDiscount, freeUnits: selected.map(u => u.key) });
  }
  const items = priced.map(line => {
    const own = units.filter(u => u.lineId === line.id), total = own.reduce((n,u) => n+u.current,0);
    return { lineId: line.id, productId: line.product_id, sku: line.sku, name: line.product_name, quantity: line.quantity,
      variantDetails:{shape:line.shape,length:line.length,sizing_preset:line.sizing_preset,custom_measurements:line.custom_measurements},
      regularUnitCents: line.regularUnitCents, baselineUnitCents: line.baselineUnitCents,
      baselineTotalCents: line.baselineUnitCents*line.quantity, totalCents: total,
      automaticDiscountCents: (line.regularUnitCents-line.baselineUnitCents)*line.quantity,
      newDiscountCents: line.baselineUnitCents*line.quantity-total,
      units: own.map(u => ({ key: u.key, totalCents: u.current })) };
  });
  const subtotal = priced.reduce((n,l) => n+l.regularUnitCents*l.quantity,0), baselineTotal = items.reduce((n,l) => n+l.baselineTotalCents,0), productTotal = items.reduce((n,l) => n+l.totalCents,0);
  const result = { schemaVersion: 1, currency: "INR", items, appliedRules: applied, subtotalCents: subtotal,
    baselineProductTotalCents: baselineTotal, automaticDiscountCents: subtotal-baselineTotal,
    newDiscountCents: baselineTotal-productTotal, productTotalCents: productTotal,
    shipping: { ...shipping, originalCents: shipping.cents, cents: shippingCents },
    recordedTotalCents: productTotal+shippingCents, finalPayableCents: shipping.status === "confirmed" ? productTotal+shippingCents : null,
    sourceRevision, sendAllowed: false };
  result.orderLines = items.flatMap(item => [...new Set(item.units.map(u => u.totalCents))].map(price => ({
    cartLineId: item.lineId, productId: item.productId, sku: item.sku, name: item.name, variantDetails:item.variantDetails, unitPriceCents: price,
    quantity: item.units.filter(u => u.totalCents === price).length,
    totalCents: price*item.units.filter(u => u.totalCents === price).length,
  })));
  result.factsDigest = sha(result);
  return result;
}
module.exports = { calculate, cents };
