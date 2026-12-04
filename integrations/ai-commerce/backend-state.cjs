"use strict";
const { fault } = require("./config.cjs");
const { identity } = require("./security.cjs");
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// A trusted backend-only adapter. It cannot be reached through Hermes or a model tool.
// The supplied db must be the owning backend's established connection, never passed into the runtime.
class BackendState {
  constructor(db, config) { this.db = db; this.config = config; }
  async verifyEntity(subjectId, entity, type) {
    if (!UUID.test(entity)) return false;
    const table = type === "order_completed" ? "orders" : "carts";
    const row = (await this.db.query(`SELECT user_id FROM ${table} WHERE id=$1`, [entity])).rows[0];
    return Boolean(row?.user_id && identity(this.config, "website_subject", row.user_id) === subjectId);
  }
  async read({ subjectId, customerId, entities }) {
    if (!UUID.test(customerId) || identity(this.config, "website_subject", customerId) !== subjectId || !Array.isArray(entities) || entities.length > 200) throw fault("WORKFLOW_IDENTITY_REJECTED", 403);
    const account = (await this.db.query(`SELECT u.id FROM users u WHERE u.id=$1 AND u.is_active=true
      AND (u.email_verified_at IS NOT NULL OR u.phone_verified_at IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id)`, [customerId])).rows[0];
    if (!account) throw fault("VERIFIED_CUSTOMER_REQUIRED", 403);
    const result = {};
    for (const item of entities) {
      if (identity(this.config, "website_entity", subjectId, item.entity) !== item.digest) throw fault("WORKFLOW_ENTITY_MISMATCH", 403);
      if (!["cart_updated", "checkout_started"].includes(item.type)) { result[item.digest] = { owned: true, converted: false, emptyCart: false }; continue; }
      if (!UUID.test(item.entity)) { result[item.digest] = { owned: false }; continue; }
      const cart = (await this.db.query(`SELECT c.id,(SELECT count(*)::integer FROM cart_items ci WHERE ci.cart_id=c.id) AS item_count,
        EXISTS(SELECT 1 FROM checkout_attempts ca JOIN orders o ON o.id=ca.order_id WHERE ca.cart_id=c.id AND o.user_id=$2) AS converted
        FROM carts c WHERE c.id=$1 AND c.user_id=$2`, [item.entity, customerId])).rows[0];
      result[item.digest] = cart ? { owned: true, converted: cart.converted, emptyCart: cart.item_count === 0 } : { owned: false };
    }
    return { verifiedAt: new Date().toISOString(), entities: result };
  }
}
module.exports = { BackendState };
