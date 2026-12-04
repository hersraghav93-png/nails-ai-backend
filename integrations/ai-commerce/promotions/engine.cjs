"use strict";
const crypto = require("node:crypto");
const { calculateItemPricing } = require("../../../src/services/pricingEngine");
const { UUID, fail, sha, coupon, validateRule, applicable } = require("./rules.cjs");
const { calculate, cents } = require("./calculator.cjs");

function freeze(value) { if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
function stable(value) { return Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])) : value; }
class PromotionEngine {
  constructor(pool, { identityKey, shippingProvider, allowIsolatedCheckout = false } = {}) {
    if (typeof identityKey !== "string" || identityKey.length < 32) throw fail("PROMOTION_IDENTITY_KEY_REQUIRED");
    this.pool = pool; this.key = identityKey; this.allowCheckout = allowIsolatedCheckout;
    this.shippingProvider = shippingProvider || (async () => ({ cents: 0, status: "confirmation_required", source: "existing_checkout_zero_placeholder" }));
  }
  digest(...parts) { return crypto.createHmac("sha256", this.key).update(JSON.stringify(parts)).digest("hex"); }
  async tx(fn) {
    const db = await this.pool.connect();
    try { await db.query("BEGIN"); const result = await fn(db); await db.query("COMMIT"); return result; }
    catch (e) { await db.query("ROLLBACK"); throw e; } finally { db.release(); }
  }
  assertFixture() {
    const p = this.pool.options || {};
    if (process.env.NODE_ENV !== "test" || !["127.0.0.1", "localhost"].includes(p.host) || !/^(checkout_\d+|nbd_ai_test[\w-]*)$/.test(p.database || "")) throw fail("ISOLATED_TEST_ONLY", 403);
  }
  async saveDraft(definition) {
    if (!definition || typeof definition !== "object" || Array.isArray(definition)) throw fail("INVALID_PROMOTION_RULE");
    if (definition.active === true) throw fail("PROMOTION_ACTIVATION_NOT_APPROVED", 403);
    const id = crypto.randomUUID();
    await this.pool.query("INSERT INTO nbd_promotions.rules(id,definition) VALUES($1,$2)", [id, JSON.stringify(definition)]);
    return { id, active: false, businessApprovalRequired: true };
  }
  async activateForTest(id, definition) {
    this.assertFixture();
    const r = validateRule(definition);
    const result = await this.pool.query("UPDATE nbd_promotions.rules SET definition=$2,coupon=$3,active=true,approval_digest=$4,version=version+1 WHERE id=$1 RETURNING id", [id, JSON.stringify(r), r.coupon, this.digest("synthetic_test_approval", id, r)]);
    if (!result.rowCount) throw fail("PROMOTION_NOT_FOUND", 404);
  }
  validateInput(input, commit = false) {
    const allowed = ["cartId", "auth", "couponCodes", "selectedRuleIds", "freeUnits", ...(commit ? ["idempotencyKey", "expectedQuoteDigest"] : [])];
    if (!input || Object.keys(input).some(k => !allowed.includes(k)) || !UUID.test(input.cartId || "") || !input.auth || typeof input.auth !== "object" ||
        Object.keys(input.auth).some(k => !["userId", "sessionToken"].includes(k))) throw fail("INVALID_PROMOTION_REQUEST");
    const { userId, sessionToken } = input.auth;
    if (userId != null && !UUID.test(userId)) throw fail("INVALID_CUSTOMER_IDENTITY", 401);
    if (sessionToken != null && (typeof sessionToken !== "string" || sessionToken.length < 16 || sessionToken.length > 100)) throw fail("INVALID_CART_PROOF", 401);
    if (!userId && !sessionToken) throw fail("CART_PROOF_REQUIRED", 401);
    if (input.couponCodes !== undefined && (!Array.isArray(input.couponCodes) || input.couponCodes.length > 5 || new Set(input.couponCodes.map(coupon)).size !== input.couponCodes.length)) throw fail("INVALID_COUPON");
    if (input.selectedRuleIds !== undefined && (!Array.isArray(input.selectedRuleIds) || input.selectedRuleIds.length > 10 || new Set(input.selectedRuleIds).size !== input.selectedRuleIds.length || input.selectedRuleIds.some(id => !UUID.test(id)))) throw fail("INVALID_RULE_SELECTION");
    if (commit && (typeof input.idempotencyKey !== "string" || input.idempotencyKey.length < 8 || input.idempotencyKey.length > 128 ||
      (input.expectedQuoteDigest != null && !/^[a-f0-9]{64}$/.test(input.expectedQuoteDigest)))) throw fail("INVALID_CHECKOUT_RETRY_KEY");
  }
  async principal(db, auth) {
    if (auth.userId) {
      const user = (await db.query(`SELECT id,email_verified_at,phone_verified_at FROM users WHERE id=$1 AND is_active=true FOR UPDATE`, [auth.userId])).rows[0];
      if (!user || (await db.query("SELECT 1 FROM user_roles WHERE user_id=$1 LIMIT 1", [auth.userId])).rowCount) throw fail("CUSTOMER_IDENTITY_REJECTED", 403);
      return { actor: this.digest("account", user.id), userId: user.id, verified: Boolean(user.email_verified_at || user.phone_verified_at) };
    }
    return { actor: this.digest("guest", auth.sessionToken), userId: null, verified: false };
  }
  async cart(db, input, { includeExpired = false } = {}) {
    const result = await db.query(`SELECT * FROM carts WHERE id=$1 AND (user_id=$2 OR (user_id IS NULL AND session_token=$3))
      ${includeExpired ? "" : "AND expires_at>clock_timestamp()"} FOR UPDATE`, [input.cartId, input.auth.userId || null, input.auth.sessionToken || null]);
    if (!result.rowCount) throw fail("CART_NOT_FOUND", 404);
    return result.rows[0];
  }
  async history(db, principal, policy) {
    if (!principal.verified) throw fail("VERIFIED_CUSTOMER_REQUIRED", 403);
    const where = { non_cancelled: "order_status<>'CANCELLED'", paid_non_refunded: "order_status<>'CANCELLED' AND payment_status='VERIFIED'", delivered: "order_status<>'CANCELLED' AND fulfilment_status='DELIVERED' AND payment_status<>'REFUNDED'" }[policy];
    return Number((await db.query(`SELECT count(*) AS n FROM orders WHERE user_id=$1 AND ${where}`, [principal.userId])).rows[0].n);
  }
  async selectRules(db, input, principal, now, lock = false) {
    const rows = (await db.query(`SELECT * FROM nbd_promotions.rules WHERE active=true ORDER BY id ${lock ? "FOR UPDATE" : ""}`)).rows;
    if (rows.length > 100) throw fail("PROMOTION_CAPACITY_EXCEEDED", 503);
    const codes = (input.couponCodes || []).map(coupon), selected = input.selectedRuleIds;
    for (const code of codes) if (!rows.some(r => r.coupon === code)) throw fail("COUPON_INVALID_OR_INACTIVE");
    for (const id of selected || []) if (!rows.some(r => r.id === id && (!r.coupon || codes.includes(r.coupon)))) throw fail("PROMOTION_SELECTION_NOT_ALLOWED", 403);
    const applied = [];
    for (const row of rows) {
      const explicit = codes.includes(row.coupon) || (selected || []).includes(row.id);
      if (row.coupon && !codes.includes(row.coupon)) continue;
      if (!row.coupon && selected && !selected.includes(row.id)) continue;
      const r = validateRule(row.definition);
      let reason;
      if (now < Date.parse(r.startsAt)) reason = "PROMOTION_NOT_STARTED";
      else if (r.endsAt && now >= Date.parse(r.endsAt)) reason = "PROMOTION_EXPIRED";
      else if (!principal.userId && !r.allowGuest) reason = "VERIFIED_CUSTOMER_REQUIRED";
      else if (r.maxTotalUses !== null && row.uses >= r.maxTotalUses) reason = "PROMOTION_REDEMPTION_LIMIT";
      if (!reason && r.customerEligibility !== "any") {
        const n = await this.history(db, principal, r.qualifyingOrders);
        if ((r.customerEligibility === "first_order" && n !== 0) || (r.customerEligibility === "returning" && n === 0)) reason = "CUSTOMER_NOT_ELIGIBLE";
      }
      if (!reason && r.maxUsesPerCustomer !== null) {
        if (!principal.verified) reason = "VERIFIED_CUSTOMER_REQUIRED";
        else if (Number((await db.query("SELECT count(*) AS n FROM nbd_promotions.redemptions WHERE rule_id=$1 AND actor_digest=$2", [row.id, principal.actor])).rows[0].n) >= r.maxUsesPerCustomer) reason = "CUSTOMER_REDEMPTION_LIMIT";
      }
      if (reason) { if (explicit) throw fail(reason, 409); continue; }
      applied.push({ id: row.id, version: row.version, definition: r, explicit });
    }
    return applied;
  }
  async quoteInTransaction(db, input, principal, lockRules) {
    const cart = await this.cart(db, input);
    const lines = (await db.query(`SELECT ci.id,ci.product_id,ci.quantity,ci.shape,ci.length,ci.sizing_preset,ci.custom_measurements,p.sku,p.name AS product_name,p.category_id,p.base_price,p.is_available,p.is_archived
      FROM cart_items ci JOIN products p ON p.id=ci.product_id WHERE ci.cart_id=$1 ORDER BY ci.id`, [cart.id])).rows;
    if (!lines.length) throw fail("EMPTY_CART");
    const stamp = (await db.query("SELECT clock_timestamp() AS stamp")).rows[0].stamp.getTime();
    const candidates = await this.selectRules(db, input, principal, stamp, lockRules);
    const rules = candidates.filter(row => {
      const eligible = lines.filter(line => {
        const old = calculateItemPricing(line, line.quantity);
        return applicable(row.definition, { ...line, automaticDiscountCents:cents(old.basePrice)-cents(old.unitPrice) });
      });
      const groups = row.definition.grouping === "same_sku" ? [...new Set(eligible.map(l => l.sku))].map(sku => eligible.filter(l => l.sku === sku)) : [eligible];
      const enough = row.definition.kind !== "buy_two_get_one" || groups.some(g => g.reduce((n,l) => n+l.quantity,0)>=3);
      if ((!eligible.length || !enough) && row.explicit) throw fail(!eligible.length ? "NO_ELIGIBLE_PRODUCTS" : "PROMOTION_QUANTITY_NOT_MET");
      return eligible.length && enough;
    });
    const shipping = await this.shippingProvider({ db, cartId: cart.id, userId: principal.userId });
    // The shipping provider is trusted backend code. No client-supplied fee is accepted.
    if (!shipping || typeof shipping !== "object" || Object.keys(shipping).some(k => !["cents", "status", "source", "evidenceDigest"].includes(k))) throw fail("UNTRUSTED_SHIPPING_QUOTE");
    const result = calculate({ lines, rules, shipping, freeUnits: input.freeUnits || {}, sourceRevision: sha(lines) });
    result.quoteDigest = this.digest("quote", principal.actor, cart.id, result);
    return freeze(result);
  }
  async quote(input) {
    this.validateInput(input);
    return this.tx(async db => this.quoteInTransaction(db, input, await this.principal(db, input.auth), false));
  }
  facts(quote) {
    return freeze({ schemaVersion: 1, currency: quote.currency, factsDigest: quote.factsDigest,
      items: quote.items.map(i => ({ sku: i.sku, quantity: i.quantity, totalCents: i.totalCents, baselineTotalCents: i.baselineTotalCents })),
      appliedRules: quote.appliedRules.map(r => ({ id: r.id, name: r.name, additionalDiscountCents: r.discountCents, shippingDiscountCents: r.shippingDiscountCents, complimentaryUnitCount: r.freeUnits.length })),
      productTotalCents: quote.productTotalCents, shipping: quote.shipping, finalPayableCents: quote.finalPayableCents });
  }
  async catalogueFacts() {
    return this.tx(async db => {
      const products = (await db.query("SELECT sku,name,category_id,base_price,is_available,is_archived FROM products WHERE is_archived=false AND sku NOT IN ('PAR-009','CAS-004') ORDER BY sku")).rows;
      const now = Date.now();
      const definitions = (await db.query("SELECT id,version,definition FROM nbd_promotions.rules WHERE active=true ORDER BY id")).rows.map(r => ({ ...r, definition: validateRule(r.definition) }))
        .filter(r => now >= Date.parse(r.definition.startsAt) && (!r.definition.endsAt || now < Date.parse(r.definition.endsAt)));
      const facts = { schemaVersion: 1, currency: "INR", products: products.map(p => {
        const price = calculateItemPricing(p,1); return { sku:p.sku,name:p.name,isAvailable:p.is_available,regularUnitCents:cents(price.basePrice),currentUnitCents:cents(price.unitPrice) };
      }), conditionalRules: definitions.map(r => ({ id:r.id,version:r.version,terms:r.definition,requiresAuthoritativeCartQuote:true })) };
      return freeze({ ...facts, revision:sha(facts), verifiedAt:new Date().toISOString() });
    });
  }
  async commit(input, createOrder) {
    this.assertFixture();
    if (!this.allowCheckout || typeof createOrder !== "function") throw fail("PROMOTION_CHECKOUT_NOT_CONNECTED", 403);
    this.validateInput(input, true);
    return this.tx(async db => {
      const actorHint = this.digest(input.auth.userId ? "account" : "guest", input.auth.userId || input.auth.sessionToken);
      const keyDigest = this.digest("checkout_key", input.idempotencyKey), requestDigest = this.digest("checkout_request", input.cartId, input.couponCodes || [], input.selectedRuleIds || null, input.freeUnits || {});
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [actorHint+keyDigest]);
      const principal = await this.principal(db, input.auth);
      const prior = (await db.query("SELECT * FROM nbd_promotions.checkout_receipts WHERE actor_digest=$1 AND key_digest=$2", [principal.actor, keyDigest])).rows[0];
      if (prior) {
        await this.cart(db, input, { includeExpired: true });
        if (prior.cart_id !== input.cartId || prior.request_digest !== requestDigest) throw fail("IDEMPOTENCY_KEY_CONFLICT", 409);
        return { receiptId:prior.id,orderId:prior.order_id,quote:prior.quote,isDuplicate:true };
      }
      const quote = await this.quoteInTransaction(db, input, principal, true);
      if (quote.appliedRules.length && !input.expectedQuoteDigest) throw fail("QUOTE_CONFIRMATION_REQUIRED", 409);
      if (input.expectedQuoteDigest && input.expectedQuoteDigest !== quote.quoteDigest) throw fail("PROMOTION_QUOTE_CHANGED", 409);
      const orderId = await createOrder(db, quote, { cartId:input.cartId,userId:principal.userId });
      if (!UUID.test(orderId)) throw fail("INVALID_ORDER_ADAPTER_RESULT");
      const order = (await db.query("SELECT * FROM orders WHERE id=$1", [orderId])).rows[0];
      if (!order || (principal.userId ? order.user_id !== principal.userId : order.user_id !== null || order.guest_session_token !== input.auth.sessionToken) || cents(order.subtotal) !== quote.subtotalCents ||
          cents(order.discount_amount) !== quote.subtotalCents-quote.productTotalCents || cents(order.shipping_fee) !== quote.shipping.cents || cents(order.total_amount) !== quote.recordedTotalCents) throw fail("ORDER_SNAPSHOT_MISMATCH");
      const itemRows = (await db.query("SELECT product_id,product_name,sku,unit_price,quantity,total_price,variant_details FROM order_items WHERE order_id=$1 ORDER BY sku,unit_price,quantity", [orderId])).rows;
      const canonical = values => Object.entries(values.reduce((out,r) => {
        const v=r.variantDetails||{}, core={shape:v.shape,length:v.length,sizing_preset:v.sizing_preset,custom_measurements:v.custom_measurements};
        const k=JSON.stringify(stable([r.productId,r.name,r.sku,r.unitPriceCents,core])); out[k]=(out[k]||0)+r.quantity; return out;
      }, {})).sort();
      if (JSON.stringify(canonical(itemRows.map(r => ({ productId:r.product_id,name:r.product_name,sku:r.sku,unitPriceCents:cents(r.unit_price),quantity:r.quantity,variantDetails:r.variant_details })))) !== JSON.stringify(canonical(quote.orderLines)) ||
        itemRows.some(r => cents(r.total_price)!==cents(r.unit_price)*r.quantity)) throw fail("ORDER_ITEMS_SNAPSHOT_MISMATCH");
      const id = crypto.randomUUID();
      await db.query("INSERT INTO nbd_promotions.checkout_receipts(id,actor_digest,key_digest,request_digest,cart_id,order_id,quote) VALUES($1,$2,$3,$4,$5,$6,$7)", [id,principal.actor,keyDigest,requestDigest,input.cartId,orderId,JSON.stringify(quote)]);
      for (const rule of quote.appliedRules) {
        await db.query("UPDATE nbd_promotions.rules SET uses=uses+1 WHERE id=$1", [rule.id]);
        await db.query("INSERT INTO nbd_promotions.redemptions(id,rule_id,rule_version,receipt_id,actor_digest,amount_cents,free_units) VALUES($1,$2,$3,$4,$5,$6,$7)", [crypto.randomUUID(),rule.id,rule.version,id,principal.actor,rule.discountCents+rule.shippingDiscountCents,JSON.stringify(rule.freeUnits)]);
      }
      await db.query("DELETE FROM cart_items WHERE cart_id=$1", [input.cartId]);
      await db.query("INSERT INTO nbd_promotions.audit(code,receipt_id) VALUES('ISOLATED_CHECKOUT_COMMITTED',$1)", [id]);
      return { receiptId:id,orderId,quote,isDuplicate:false };
    });
  }
}
module.exports = { PromotionEngine };
