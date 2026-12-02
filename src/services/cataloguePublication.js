"use strict";
const crypto = require("node:crypto");
const { getPool } = require("../db/pool");
const { calculateItemPricing } = require("./pricingEngine");
const { getApprovedDesign } = require("./catalogueDesigns");

// Previously approved permanent removals. No price, stock or historical rows are rewritten.
const RETIRED_SKUS = ["PAR-009", "CAS-004"];
function allowedPublicationTarget(endpoint,environment=process.env.NODE_ENV) {
  try {
    const url=new URL(endpoint),stage=["staging","stage"].includes(String(environment).toLowerCase());
    return url.protocol==="https:" && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith(".pages.dev") || (stage && url.hostname==="nbd-catalogue-phase2c-staging.hersraghav93.workers.dev" && url.pathname==="/backend/hint"));
  } catch {return false;}
}
function assertStableIdentity(existing, update) {
  // The existing application publishes on creation; it has no private draft state.
  // Archiving a formerly public record must not make its identity editable again.
  if ((update.slug !== undefined && update.slug.trim().toLowerCase() !== existing.slug) ||
      (update.sku !== undefined && update.sku.trim().toUpperCase() !== existing.sku)) {
    throw Object.assign(new Error("Published SKU and slug are permanent. You may edit the product name."), { statusCode: 409, code: "PUBLISHED_IDENTITY_IMMUTABLE" });
  }
}
async function exportCatalogue() {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const stamp = (await client.query("SELECT transaction_timestamp() AS snapshot_at")).rows[0].snapshot_at.toISOString();
    const { rows } = await client.query(`SELECT p.*, c.name AS category_name FROM products p
      JOIN product_categories c ON c.id=p.category_id WHERE p.is_archived=FALSE AND NOT (p.sku=ANY($1)) ORDER BY p.sku`, [RETIRED_SKUS]);
    const images = (await client.query("SELECT product_id,image_url,alt_text,is_hero,display_order FROM product_images ORDER BY display_order,is_hero DESC,image_url")).rows;
    const variants = (await client.query("SELECT product_id,shape,length,sizing_mode,price_adjustment FROM product_variants WHERE is_available=TRUE ORDER BY shape,length")).rows;
    const products = rows.map(p => {
      const pricing = calculateItemPricing(p, 1), design = getApprovedDesign(p.sku);
      return { sku:p.sku, slug:p.slug, name:p.name, description:design?.description || p.description,
        categoryId:p.category_id, categoryName:p.category_name, craftsmanshipDetails:p.craftsmanship_details,
        basePrice:pricing.basePrice, effectivePrice:pricing.unitPrice, isPromoApplied:pricing.isPromoApplied,
        promoName:pricing.promoName, isAvailable:p.is_available, isMadeToOrder:p.is_made_to_order,
        modifiedAt:p.updated_at.toISOString(),
        images:design ? [{imageUrl:design.imageUrl,altText:p.name+" nail design"}] : images.filter(i=>i.product_id===p.id).map(i=>({imageUrl:i.image_url,altText:i.alt_text||p.name})),
        variants:variants.filter(v=>v.product_id===p.id).map(v=>({shape:v.shape,length:v.length,sizingMode:v.sizing_mode,priceAdjustment:Number(v.price_adjustment)||0})) };
    });
    await client.query("COMMIT");
    return { schemaVersion:1, currency:"INR", revision:crypto.createHash("sha256").update(JSON.stringify(products)).digest("hex"), verifiedAt:stamp, products };
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
}
async function notifyPublication() {
  // Narrowly scoped staging webhook. Missing configuration is a visible deployment gate.
  const endpoint = process.env.CATALOGUE_PUBLICATION_WEBHOOK;
  const secret = process.env.CATALOGUE_PUBLICATION_SECRET;
  if (!endpoint || !secret) return { delivered:false, reason:"not_configured" };
  if (!allowedPublicationTarget(endpoint)) return { delivered:false, reason:"unsafe_target" };
  const url = new URL(endpoint);
  const body = JSON.stringify({ id:crypto.randomUUID(), type:"catalogue.changed", timestamp:new Date().toISOString() });
  const signature = crypto.createHmac("sha256", secret).update(body).digest("hex");
  try { const res = await fetch(url, {method:"POST", headers:{"Content-Type":"application/json","X-Catalogue-Signature":signature},body,signal:AbortSignal.timeout(3000)});
    return {delivered:res.ok};
  } catch { return {delivered:false,reason:"delivery_failed"}; }
}
module.exports = { RETIRED_SKUS, assertStableIdentity, exportCatalogue, notifyPublication, allowedPublicationTarget };
