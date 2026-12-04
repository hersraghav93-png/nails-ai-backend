"use strict";

const crypto = require("node:crypto");
const { fault } = require("./config.cjs");
const { identity, seal, unseal } = require("./security.cjs");
const { isGrounded } = require("./actions.cjs");

class Outbound {
  constructor(store, config) { this.store = store; this.config = config; }
  async kill(reason) {
    if (typeof reason !== "string" || reason.length < 8) throw fault("EVIDENCE_REQUIRED");
    return this.store.tx(async db => {
      await db.query("UPDATE nbd_ai.controls SET inference_killed=true,outbound_killed=true,marketing_killed=true,version=version+1 WHERE id=true");
      await this.store.audit(db, "GLOBAL_KILL_SWITCH", "operator");
      return { killed: true, outboundEnabled: false };
    });
  }
  async bindRoute(e) {
    // e must be the server-normalized verified event, never a model-selected recipient.
    if (!e.route || !this.config.testBindings.some(b => b.channel === e.channel && b.accountId === e.route.accountId && b.subjectId === e.route.subjectId)) throw fault("UNAPPROVED_ROUTE", 403);
    const route = { channel: e.channel, accountId: e.route.accountId, subjectId: e.route.subjectId };
    if (identity(this.config, "conversation", route.channel, route.accountId, route.subjectId) !== e.conversationId) throw fault("ROUTE_SCOPE_MISMATCH", 403);
    await this.store.tx(async db => {
      await db.query("SELECT id FROM nbd_ai.conversations WHERE id=$1 FOR UPDATE", [e.conversationId]);
      const prior = (await db.query("SELECT * FROM nbd_ai.routes WHERE conversation_id=$1", [e.conversationId])).rows[0];
      if (prior && JSON.stringify(unseal(this.config, prior.ciphertext, e.conversationId)) !== JSON.stringify(route)) throw fault("ROUTE_REBIND_FORBIDDEN", 403);
      await db.query(`INSERT INTO nbd_ai.routes(conversation_id,channel,account_digest,ciphertext) VALUES($1,$2,$3,$4)
        ON CONFLICT(conversation_id) DO NOTHING`, [e.conversationId, e.channel, identity(this.config, "account", e.channel, route.accountId), seal(this.config, route, e.conversationId)]);
    });
  }
  async stageSupport(job, response) {
    if (!isGrounded(response)) throw fault("GROUNDED_RESPONSE_REQUIRED", 422);
    return this.store.tx(async db => {
      const c = (await db.query("SELECT * FROM nbd_ai.conversations WHERE id=$1 FOR UPDATE", [job.conversation_id])).rows[0];
      const route = (await db.query("SELECT * FROM nbd_ai.routes WHERE conversation_id=$1", [job.conversation_id])).rows[0];
      if (!c || !route || c.state !== "active" || !c.support_consent || c.version !== job.conversationVersion) throw fault("OUTBOUND_CONSENT_REVOKED", 403);
      const payload = { kind: "grounded_support", action: response.action, rendererVersion: 1, digest: response.digest };
      const key = identity(this.config, "support_outbox", job.id); // one logical reply regardless of model retry/draft revision
      const id = crypto.randomUUID();
      const result = await db.query(`INSERT INTO nbd_ai.outbox(id,conversation_id,conversation_version,route_version,channel,purpose,recipient_digest,dedupe_key,ciphertext)
        VALUES($1,$2,$3,$4,$5,'support',$6,$7,$8) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
      [id, c.id, c.version, route.version, c.channel, c.id, key, seal(this.config, payload, id)]);
      const outboxId = result.rowCount ? id : (await db.query("SELECT id FROM nbd_ai.outbox WHERE dedupe_key=$1", [key])).rows[0].id;
      await this.store.audit(db, "OUTBOUND_STAGED_FOR_REVIEW", "worker", c.id, job.id);
      return { id: outboxId, sendAllowed: false };
    });
  }
  async policy(db, row, now = new Date()) {
    const controls = (await db.query("SELECT * FROM nbd_ai.controls WHERE id=true")).rows[0];
    if (!controls || controls.outbound_killed) return "GLOBAL_KILL_SWITCH";
    if (!row.approved) return "HUMAN_APPROVAL_REQUIRED";
    if (new Date(row.expires_at) <= now) return "MESSAGE_EXPIRED";
    if (row.purpose !== "support") return "MARKETING_DISPATCH_NOT_APPROVED";
    const c = (await db.query("SELECT * FROM nbd_ai.conversations WHERE id=$1 FOR UPDATE", [row.conversation_id])).rows[0];
    if (!c || c.state !== "active" || !c.support_consent || c.version !== row.conversation_version) return "CONSENT_OR_TAKEOVER_CHANGED";
    const route = (await db.query("SELECT * FROM nbd_ai.routes WHERE conversation_id=$1", [c.id])).rows[0];
    if (!route || route.version !== row.route_version) return "RECIPIENT_BINDING_CHANGED";
    const target = unseal(this.config, route.ciphertext, c.id);
    if (!this.config.testBindings.some(b => b.channel === target.channel && b.accountId === target.accountId && b.subjectId === target.subjectId)) return "RECIPIENT_NOT_APPROVED";
    const age = now - new Date(c.last_customer_at);
    if (age < -300000) return "INVALID_CHANNEL_CLOCK";
    if (["whatsapp", "instagram", "messenger"].includes(row.channel) && age >= 24 * 3600000) return "CHANNEL_WINDOW_CLOSED";
    // Conservative 24h support-only window. No ad exceptions, tags or template fallback to evade it.
    return { target, channel: row.channel };
  }
  async preview(id) {
    return this.store.tx(async db => {
      await db.query("SELECT c.id FROM nbd_ai.conversations c JOIN nbd_ai.outbox o ON o.conversation_id=c.id WHERE o.id=$1 FOR UPDATE OF c", [id]);
      const row = (await db.query("SELECT * FROM nbd_ai.outbox WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (!row) throw fault("OUTBOUND_NOT_FOUND", 404);
      const policy = await this.policy(db, row);
      return { id, status: row.status, policy: typeof policy === "string" ? policy : "ELIGIBLE_FOR_TEST_SIMULATION",
        actualMessaging: "disabled", sendAllowed: false };
    });
  }
  async simulate(id, { renderFresh, transport } = {}) {
    // There is no real transport implementation. Tests exercise the state machine through a marked simulator.
    if (process.env.NODE_ENV !== "test" || transport?.simulated !== true || typeof renderFresh !== "function") throw fault("LIVE_OUTBOUND_DISABLED", 403);
    const lease = await this.store.tx(async db => {
      await db.query("SELECT c.id FROM nbd_ai.conversations c JOIN nbd_ai.outbox o ON o.conversation_id=c.id WHERE o.id=$1 FOR UPDATE OF c", [id]);
      const row = (await db.query("SELECT * FROM nbd_ai.outbox WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (!row || !["review", "failed"].includes(row.status)) throw fault("OUTBOUND_NOT_DISPATCHABLE", 409);
      if (!(await db.query("SELECT 1 FROM nbd_ai.outbox WHERE id=$1 AND available_at<=clock_timestamp()", [id])).rowCount) throw fault("OUTBOUND_NOT_YET_DUE", 409);
      const policy = await this.policy(db, row);
      if (typeof policy === "string") return { blocked: policy };
      await db.query("UPDATE nbd_ai.outbox SET status='dispatching',attempts=attempts+1,lease_until=now()+interval '30 seconds' WHERE id=$1", [id]);
      return { row, policy, payload: unseal(this.config, row.ciphertext, id) };
    });
    if (lease.blocked) return { status: "suppressed", reason: lease.blocked };
    try {
      const refreshStarted = performance.now();
      const response = await renderFresh(lease.payload);
      const current = await this.store.tx(db => this.policy(db, lease.row));
      if (typeof current === "string") {
        await this.store.pool.query("UPDATE nbd_ai.outbox SET status='suppressed',lease_until=null WHERE id=$1", [id]);
        return { status: "suppressed", reason: current };
      }
      if (!isGrounded(response, refreshStarted)) throw fault("UNVALIDATED_RESPONSE", 422);
      const receipt = await transport.send({ channel: current.channel, target: current.target,
        text: response.disclosure + "\n\n" + response.body, idempotencyKey: id });
      if (!receipt || typeof receipt.id !== "string" || !receipt.id.startsWith("sim_")) throw fault("UNVERIFIED_SIMULATOR_RECEIPT", 503);
      await this.store.tx(async db => {
        await db.query("UPDATE nbd_ai.outbox SET status='accepted',provider_id=$2,provider_accepted_at=now(),lease_until=null WHERE id=$1 AND status='dispatching'", [id, receipt.id]);
        await this.store.audit(db, "SIMULATED_PROVIDER_ACCEPTED", "worker", lease.row.conversation_id);
      });
      return { status: "accepted", simulated: true };
    } catch (e) {
      const definite = e.code === "DEFINITE_PROVIDER_REJECTION" || e.code === "UNVALIDATED_RESPONSE";
      await this.store.pool.query("UPDATE nbd_ai.outbox SET status=$2,lease_until=null WHERE id=$1 AND status='dispatching'", [id, definite ? "failed" : "unknown"]);
      return { status: definite ? "failed" : "unknown", simulated: true };
    }
  }
  async reconcileExpiredLeases() {
    return this.store.pool.query("UPDATE nbd_ai.outbox SET status='unknown',lease_until=null WHERE status='dispatching' AND lease_until<now()");
  }
  async delivery({ channel, accountId, subjectId, providerId, eventId, status, timestamp }) {
    if (!["accepted", "delivered", "read", "failed"].includes(status) || !Number.isFinite(Date.parse(timestamp)) || Date.parse(timestamp) > Date.now() + 300000 || typeof subjectId !== "string") throw fault("INVALID_DELIVERY_EVENT");
    return this.store.tx(async db => {
      const row = (await db.query(`SELECT o.* FROM nbd_ai.outbox o JOIN nbd_ai.routes r ON r.conversation_id=o.conversation_id
        WHERE o.channel=$1 AND o.provider_id=$2 AND r.account_digest=$3 FOR UPDATE OF o`,
      [channel, providerId, identity(this.config, "account", channel, accountId)])).rows[0];
      if (!row) return { status: "ignored" };
      const routing = (await db.query("SELECT ciphertext FROM nbd_ai.routes WHERE conversation_id=$1", [row.conversation_id])).rows[0];
      if (unseal(this.config, routing.ciphertext, row.conversation_id).subjectId !== subjectId) return { status: "ignored" };
      const inserted = await db.query("INSERT INTO nbd_ai.delivery_events(id,outbox_id,type,provider_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
        [identity(this.config, "delivery", channel, accountId, eventId), row.id, status, timestamp]);
      if (!inserted.rowCount) return { status: "duplicate" };
      const ranks = { review: 0, dispatching: 0, unknown: 0, accepted: 1, failed: 2, delivered: 3, read: 4 };
      // A late failure cannot undo delivered/read. A failure after acceptance still matters until delivery.
      if ((status === "failed" && !["delivered", "read"].includes(row.status)) || ranks[status] > (ranks[row.status] || 0))
        await db.query("UPDATE nbd_ai.outbox SET status=$2 WHERE id=$1", [row.id, status]);
      await this.store.audit(db, "DELIVERY_EVENT_RECORDED", "ingress", row.conversation_id);
      return { status: "recorded" };
    });
  }
}
function realTransport() { throw fault("LIVE_OUTBOUND_DISABLED", 403); }
module.exports = { Outbound, realTransport };
