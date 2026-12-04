"use strict";

const crypto = require("node:crypto");
const { equal, fault } = require("./config.cjs");
const { identity, seal, unseal } = require("./security.cjs");
const TYPES = ["cart_updated", "product_saved", "checkout_started", "order_completed", "customer_registered", "followup_requested"];
const FLOW = { cart_updated: "abandoned_cart", product_saved: "saved_product", checkout_started: "incomplete_checkout", customer_registered: "welcome", followup_requested: "followup" };
const fields = { tracking: "tracking_consent", marketing: "marketing_consent", followup: "followup_consent" };

class WebsiteEvents {
  constructor(store, config) { this.store = store; this.config = config; }
  async session(verifiedIdentity) {
    // Call only after the owning backend has cryptographically verified Firebase/customer identity.
    // No HTTP parameter named userId/email/phone is accepted as an identity proof.
    if (!verifiedIdentity || verifiedIdentity.verified !== true || verifiedIdentity.role !== "customer" || typeof verifiedIdentity.id !== "string" || !verifiedIdentity.id) throw fault("VERIFIED_CUSTOMER_REQUIRED", 401);
    const id = identity(this.config, "website_subject", verifiedIdentity.id);
    await this.store.pool.query("INSERT INTO nbd_ai.website_subjects(id,identity_digest,ciphertext) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext", [id,
      identity(this.config, "verified_customer", verifiedIdentity.id), seal(this.config, { customerId: verifiedIdentity.id }, id)]);
    return { subjectId: id, token: await this.token(id) };
  }
  async token(subjectId) {
    const row = (await this.store.pool.query("SELECT version FROM nbd_ai.website_subjects WHERE id=$1", [subjectId])).rows[0];
    if (!row) throw fault("WEBSITE_SUBJECT_NOT_FOUND", 404);
    const body = Buffer.from(JSON.stringify({ purpose: "website_events", sub: subjectId, v: row.version, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
    return body + "." + crypto.createHmac("sha256", this.config.toolKey).update("website:" + body).digest("base64url");
  }
  claims(token) {
    if (typeof token !== "string" || token.length > 2048) throw fault("INVALID_WEBSITE_SESSION", 401);
    const [body, signature, extra] = token.split(".");
    const expected = crypto.createHmac("sha256", this.config.toolKey).update("website:" + body).digest("base64url");
    if (extra || !equal(signature, expected)) throw fault("INVALID_WEBSITE_SESSION", 401);
    let c; try { c = JSON.parse(Buffer.from(body, "base64url")); } catch { throw fault("INVALID_WEBSITE_SESSION", 401); }
    if (c.purpose !== "website_events" || !/^[a-f0-9]{64}$/.test(c.sub) || !Number.isSafeInteger(c.v) ||
        !Number.isSafeInteger(c.exp) || c.exp <= Date.now() / 1000 || c.exp > Date.now() / 1000 + 3600) throw fault("INVALID_WEBSITE_SESSION", 401);
    return c;
  }
  async subject(db, claims) {
    const row = (await db.query("SELECT * FROM nbd_ai.website_subjects WHERE id=$1 FOR UPDATE", [claims.sub])).rows[0];
    if (!row || row.version !== claims.v) throw fault("WEBSITE_SESSION_REVOKED", 403);
    return row;
  }
  async consent(token, purpose, granted, evidence) {
    const claims = this.claims(token);
    if (!Object.hasOwn(fields, purpose) || typeof granted !== "boolean" || typeof evidence !== "string" || evidence.length < 8 || evidence.length > 500) throw fault("INVALID_WEBSITE_CONSENT");
    await this.store.tx(async db => {
      await this.subject(db, claims);
      // The SQL column comes solely from this fixed allowlist.
      await db.query(`UPDATE nbd_ai.website_subjects SET ${fields[purpose]}=$2,version=version+1,consent_at=now() WHERE id=$1`, [claims.sub, granted]);
      await db.query("INSERT INTO nbd_ai.website_consents(subject_id,purpose,granted,evidence_digest) VALUES($1,$2,$3,$4)", [claims.sub, purpose, granted, identity(this.config, "website_consent", evidence)]);
      if (!granted) {
        await db.query("UPDATE nbd_ai.workflows SET status='suppressed',reason='CONSENT_REVOKED' WHERE subject_id=$1", [claims.sub]);
        if (purpose === "tracking") {
          const events = (await db.query("SELECT id FROM nbd_ai.website_events WHERE subject_id=$1 AND erased_at IS NULL", [claims.sub])).rows;
          for (const e of events) await db.query("UPDATE nbd_ai.website_events SET ciphertext=$2,expires_at=now(),erased_at=now() WHERE id=$1", [e.id, seal(this.config, { erased: true }, e.id)]);
        }
      }
      await this.store.audit(db, granted ? "WEBSITE_CONSENT_GRANTED" : "WEBSITE_CONSENT_REVOKED", "ingress");
    });
    return { token: await this.token(claims.sub), recorded: true };
  }
  async record(token, input, { source = "browser", verifyEntity } = {}) {
    const claims = this.claims(token);
    if (!input || Object.keys(input).some(k => !["id", "type", "entity", "skus"].includes(k)) || !TYPES.includes(input.type) ||
        typeof input.id !== "string" || !/^[\w-]{8,128}$/.test(input.id) || typeof input.entity !== "string" || !/^[\w-]{1,128}$/.test(input.entity) ||
        !Array.isArray(input.skus) || input.skus.length > 20 || !input.skus.every(s => typeof s === "string" && /^[A-Z]{2,10}-\d{2,8}$/.test(s))) throw fault("INVALID_WEBSITE_EVENT");
    if (!["browser", "backend"].includes(source) || (source !== "backend" && ["order_completed", "customer_registered"].includes(input.type))) throw fault("BACKEND_EVENT_REQUIRED", 403);
    if (["cart_updated", "checkout_started", "order_completed"].includes(input.type) && (!verifyEntity || !(await verifyEntity(claims.sub, input.entity, input.type)))) throw fault("ENTITY_OWNERSHIP_REQUIRED", 403);
    return this.store.tx(async db => {
      const subject = await this.subject(db, claims);
      if (!subject.tracking_consent) throw fault("TRACKING_CONSENT_REQUIRED", 403);
      const id = identity(this.config, "website_event", claims.sub, input.id), entity = identity(this.config, "website_entity", claims.sub, input.entity);
      if ((await db.query("SELECT 1 FROM nbd_ai.website_events WHERE id=$1", [id])).rowCount) return { status: "duplicate" };
      await this.store.quota(db, "website:" + claims.sub, 20);
      await db.query(`INSERT INTO nbd_ai.website_events(id,subject_id,consent_version,type,entity_digest,ciphertext,source)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [id, claims.sub, subject.version, input.type, entity, seal(this.config, { skus: input.skus, entity: input.entity }, id), source]);
      if (input.type === "order_completed") await db.query("UPDATE nbd_ai.workflows SET status='suppressed',reason='CONVERTED' WHERE subject_id=$1 AND entity_digest=$2", [claims.sub, entity]);
      await this.store.audit(db, "WEBSITE_EVENT_RECORDED", "ingress");
      return { status: "stored", eventId: id };
    });
  }
  async plan(subjectId, { readAuthoritativeState, now = new Date() }) {
    if (typeof readAuthoritativeState !== "function") throw fault("BACKEND_WORKFLOW_STATE_REQUIRED", 503);
    const initialSubject = (await this.store.pool.query("SELECT * FROM nbd_ai.website_subjects WHERE id=$1", [subjectId])).rows[0];
    if (!initialSubject) throw fault("WEBSITE_SUBJECT_NOT_FOUND", 404);
    if (!initialSubject.tracking_consent || !initialSubject.marketing_consent) return [];
    const initialEvents = (await this.store.pool.query("SELECT * FROM nbd_ai.website_events WHERE subject_id=$1 AND expires_at>now() ORDER BY occurred_at DESC LIMIT 200", [subjectId])).rows;
    // Only the trusted owning backend adapter receives these decrypted IDs. No model/tool/HTTP response does.
    const state = await readAuthoritativeState({ subjectId, customerId: unseal(this.config, initialSubject.ciphertext, subjectId).customerId,
      entities: initialEvents.map(e => ({ digest: e.entity_digest, type: e.type, entity: unseal(this.config, e.ciphertext, e.id).entity })) });
    if (!state || !Number.isFinite(Date.parse(state.verifiedAt)) || Math.abs(now - new Date(state.verifiedAt)) > 300000) throw fault("STALE_WORKFLOW_STATE", 503);
    return this.store.tx(async db => {
      const subject = (await db.query("SELECT * FROM nbd_ai.website_subjects WHERE id=$1 FOR UPDATE", [subjectId])).rows[0];
      if (!subject) throw fault("WEBSITE_SUBJECT_NOT_FOUND", 404);
      const rows = (await db.query("SELECT * FROM nbd_ai.website_events WHERE subject_id=$1 AND expires_at>now() ORDER BY occurred_at DESC,id", [subjectId])).rows;
      const proposed = [];
      const seen = new Set();
      for (const e of rows) {
        const type = FLOW[e.type];
        if (!type) continue;
        const logical = type + ":" + e.entity_digest;
        if (seen.has(logical)) continue; seen.add(logical);
        let reason = "REVIEW_REQUIRED";
        const current = state.entities ? state.entities[e.entity_digest] : state;
        if (!subject.tracking_consent || !subject.marketing_consent || e.consent_version !== subject.version) reason = "CONSENT_REQUIRED";
        else if (type === "followup" && !subject.followup_consent) reason = "FOLLOWUP_PERMISSION_REQUIRED";
        else if (!current || current.owned === false || current.takeover === true || (["abandoned_cart", "incomplete_checkout"].includes(type) && (current.converted === true || current.emptyCart === true))) reason = "CUSTOMER_STATE_SUPPRESSED";
        else if (subject.last_marketing_at && now - new Date(subject.last_marketing_at) < 86400000) reason = "FREQUENCY_CAP";
        else if (["abandoned_cart", "incomplete_checkout", "saved_product"].includes(type) && now - new Date(e.occurred_at) < 45 * 60000) continue;
        const existing = await db.query("SELECT 1 FROM nbd_ai.workflows WHERE subject_id=$1 AND type=$2 AND entity_digest=$3", [subjectId, type, e.entity_digest]);
        if (existing.rowCount) continue;
        const id = crypto.randomUUID();
        await db.query("INSERT INTO nbd_ai.workflows(id,subject_id,event_id,type,entity_digest,status,reason) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [id, subjectId, e.id, type, e.entity_digest, reason === "REVIEW_REQUIRED" ? "review" : "suppressed", reason]);
        if (reason === "REVIEW_REQUIRED") {
          subject.last_marketing_at = now;
          await db.query("UPDATE nbd_ai.website_subjects SET last_marketing_at=$2 WHERE id=$1", [subjectId, now]);
        }
        proposed.push({ id, type, reason, skus: unseal(this.config, e.ciphertext, e.id).skus || [], sendAllowed: false });
      }
      await this.store.audit(db, "WEBSITE_WORKFLOWS_REVIEWED", "worker");
      return proposed;
    });
  }
  async prune() {
    return this.store.tx(async db => {
      const rows = (await db.query("SELECT id FROM nbd_ai.website_events WHERE expires_at<now() AND erased_at IS NULL FOR UPDATE")).rows;
      for (const e of rows) await db.query("UPDATE nbd_ai.website_events SET ciphertext=$2,erased_at=now() WHERE id=$1", [e.id, seal(this.config, { erased: true }, e.id)]);
      await db.query("DELETE FROM nbd_ai.email_tokens WHERE kind='confirm' AND expires_at<now()-interval '1 day'");
      await db.query(`DELETE FROM nbd_ai.routes r USING nbd_ai.conversations c WHERE r.conversation_id=c.id
        AND c.last_customer_at<now()-interval '7 days' AND NOT EXISTS (SELECT 1 FROM nbd_ai.outbox o
          WHERE o.conversation_id=c.id AND o.expires_at>now() AND o.status IN ('review','dispatching','unknown'))`);
      await this.store.audit(db, "PHASE_TWO_RETENTION_PRUNED", "operator");
      return { eventsErased: rows.length };
    });
  }
}
module.exports = { WebsiteEvents, TYPES };
