"use strict";
const crypto = require("node:crypto");
const { getPool } = require("../db/pool");
const { calculateItemPricing } = require("./pricingEngine");
const { getApprovedDesign } = require("./catalogueDesigns");

// Previously approved permanent removals. No price, stock or historical rows are rewritten.
const RETIRED_SKUS = ["PAR-009", "CAS-004"];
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
        variants:variants.filter(v=>v.product_id===p.id).map(v=>{const adjustment=Number(v.price_adjustment);if(!Number.isFinite(adjustment))throw Error('Invalid public variant adjustment');return {shape:v.shape,length:v.length,sizingMode:v.sizing_mode,priceAdjustment:adjustment};}) };
    });
    await client.query("COMMIT");
    return { schemaVersion:1, currency:"INR", revision:crypto.createHash("sha256").update(JSON.stringify(products)).digest("hex"), verifiedAt:stamp, products };
  } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
}
module.exports={RETIRED_SKUS,assertStableIdentity,exportCatalogue};
