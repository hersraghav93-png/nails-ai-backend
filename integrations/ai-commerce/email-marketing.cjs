"use strict";

const crypto = require("node:crypto");
const { equal, fault } = require("./config.cjs");
const { identity, seal, unseal } = require("./security.cjs");
const { isGrounded } = require("./actions.cjs");

function email(value) {
  if (typeof value !== "string" || value.length > 254 || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value)) throw fault("INVALID_EMAIL");
  return value.toLowerCase();
}
function verifySvix(raw, headers, secret, now = Date.now()) {
  if (!Buffer.isBuffer(raw) || typeof secret !== "string" || !/^whsec_[A-Za-z0-9+/]+=*$/.test(secret)) return false;
  const key = Buffer.from(secret.slice(6), "base64"), id = headers["svix-id"], stamp = headers["svix-timestamp"], signatures = headers["svix-signature"];
  if (key.length < 24 || typeof id !== "string" || !/^[\w-]{1,128}$/.test(id) || typeof stamp !== "string" || !/^\d{10}$/.test(stamp) ||
      Math.abs(now / 1000 - Number(stamp)) > 300 || typeof signatures !== "string" || signatures.length > 2048) return false;
  const signed = Buffer.concat([Buffer.from(`${id}.${stamp}.`), raw]);
  const expected = crypto.createHmac("sha256", key).update(signed).digest("base64");
  return signatures.split(" ").some(s => s.startsWith("v1,") && equal(s.slice(3), expected));
}
const escapeHtml = value => String(value).replace(/[&<>"']/g, x => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[x]));

class EmailMarketing {
  constructor(store, config, settings = {}) {
    this.store = store; this.config = config;
    this.settings = { origin: "https://UNCONFIGURED.invalid", from: "", mailingAddress: "", webhookSecret: "", approvedTestEmails: [], ...settings };
  }
  async requestOptIn(subjectId, verifiedEmail, evidence) {
    const address = email(verifiedEmail);
    if (!this.settings.approvedTestEmails.map(email).includes(address)) throw fault("EMAIL_TEST_RECIPIENT_NOT_APPROVED", 403);
    if (typeof evidence !== "string" || evidence.length < 8 || evidence.length > 500) throw fault("CONSENT_EVIDENCE_REQUIRED");
    const id = identity(this.config, "marketing_email", address), raw = crypto.randomBytes(32).toString("base64url");
    await this.store.tx(async db => {
      await db.query("SELECT pg_advisory_xact_lock(742910487)");
      const subject = (await db.query("SELECT * FROM nbd_ai.website_subjects WHERE id=$1 FOR UPDATE", [subjectId])).rows[0];
      if (!subject?.marketing_consent) throw fault("MARKETING_INTENT_REQUIRED", 403);
      const suppressed = (await db.query("SELECT * FROM nbd_ai.email_suppressions WHERE contact_id=$1", [id])).rows[0];
      if (suppressed?.permanent) throw fault("EMAIL_PERMANENTLY_SUPPRESSED", 403);
      await this.store.quota(db, "email_optin:" + id, 1);
      const contact = (await db.query("SELECT * FROM nbd_ai.email_contacts WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (contact && contact.subject_id !== subjectId) throw fault("EMAIL_IDENTITY_CONFLICT", 409);
      await db.query(`INSERT INTO nbd_ai.email_contacts(id,subject_id,ciphertext,intent_at) VALUES($1,$2,$3,now())
        ON CONFLICT(id) DO UPDATE SET intent_at=now(),version=nbd_ai.email_contacts.version+1`, [id, subjectId, seal(this.config, { address }, id)]);
      const version = (await db.query("SELECT version FROM nbd_ai.email_contacts WHERE id=$1", [id])).rows[0].version;
      await db.query(`INSERT INTO nbd_ai.email_tokens(digest,contact_id,kind,contact_version,expires_at)
        VALUES($1,$2,'confirm',$3,now()+interval '24 hours')`, [identity(this.config, "email_token", raw), id, version]);
      await this.store.audit(db, "MARKETING_CONFIRMATION_REQUESTED", "operator");
    });
    // No actual confirmation email is sent. This payload is for the reviewed test outbox.
    return { contactId: id, confirmationToken: raw, delivery: "disabled" };
  }
  async confirm(raw) {
    if (typeof raw !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return { status: "recorded" };
    return this.store.tx(async db => {
      await db.query("SELECT pg_advisory_xact_lock(742910487)");
      const token = (await db.query(`SELECT * FROM nbd_ai.email_tokens WHERE digest=$1 AND kind='confirm' FOR UPDATE`, [identity(this.config, "email_token", raw)])).rows[0];
      if (!token || token.consumed_at || new Date(token.expires_at) <= new Date()) return { status: "recorded" };
      const c = (await db.query("SELECT * FROM nbd_ai.email_contacts WHERE id=$1 FOR UPDATE", [token.contact_id])).rows[0];
      const s = (await db.query("SELECT * FROM nbd_ai.website_subjects WHERE id=$1 FOR UPDATE", [c.subject_id])).rows[0];
      const suppression = (await db.query("SELECT * FROM nbd_ai.email_suppressions WHERE contact_id=$1", [c.id])).rows[0];
      if (c.version !== token.contact_version || !s.marketing_consent || suppression?.permanent) return { status: "recorded" };
      await db.query("UPDATE nbd_ai.email_tokens SET consumed_at=now() WHERE digest=$1", [token.digest]);
      await db.query("UPDATE nbd_ai.email_contacts SET confirmed_at=now() WHERE id=$1", [c.id]);
      // Only a fresh double opt-in may clear a previous unsubscribe/manual suppression. Never clear complaints/bounces.
      await db.query("DELETE FROM nbd_ai.email_suppressions WHERE contact_id=$1 AND permanent=false", [c.id]);
      await this.store.audit(db, "MARKETING_DOUBLE_OPT_IN", "ingress");
      return { status: "recorded" };
    });
  }
  async unsubscribeToken(contactId) {
    const token = crypto.randomBytes(32).toString("base64url");
    await this.store.pool.query(`INSERT INTO nbd_ai.email_tokens(digest,contact_id,kind,contact_version)
      SELECT $1,id,'unsubscribe',version FROM nbd_ai.email_contacts WHERE id=$2`, [identity(this.config, "email_token", token), contactId]);
    return token;
  }
  async unsubscribe(raw) {
    if (typeof raw !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return { status: "recorded" };
    return this.store.tx(async db => {
      await db.query("SELECT pg_advisory_xact_lock(742910487)");
      const t = (await db.query("SELECT * FROM nbd_ai.email_tokens WHERE digest=$1 AND kind='unsubscribe'", [identity(this.config, "email_token", raw)])).rows[0];
      if (!t) return { status: "recorded" };
      const c = (await db.query("SELECT * FROM nbd_ai.email_contacts WHERE id=$1 FOR UPDATE", [t.contact_id])).rows[0];
      await db.query("UPDATE nbd_ai.email_contacts SET confirmed_at=null,version=version+1 WHERE id=$1", [c.id]);
      await db.query(`INSERT INTO nbd_ai.email_suppressions(contact_id,reason,permanent) VALUES($1,'unsubscribe',false)
        ON CONFLICT(contact_id) DO UPDATE SET reason=CASE WHEN nbd_ai.email_suppressions.permanent THEN nbd_ai.email_suppressions.reason ELSE 'unsubscribe' END`, [c.id]);
      await db.query("UPDATE nbd_ai.outbox SET status='suppressed' WHERE channel='email' AND recipient_digest=$1 AND status IN ('review','failed')", [c.id]);
      await this.store.audit(db, "MARKETING_UNSUBSCRIBED", "ingress");
      return { status: "recorded" };
    });
  }
  async eligible(db, id) {
    const c = (await db.query("SELECT * FROM nbd_ai.email_contacts WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!c?.confirmed_at) return "DOUBLE_OPT_IN_REQUIRED";
    const s = (await db.query("SELECT * FROM nbd_ai.website_subjects WHERE id=$1", [c.subject_id])).rows[0];
    if (!s?.marketing_consent) return "MARKETING_CONSENT_REVOKED";
    if ((await db.query("SELECT 1 FROM nbd_ai.email_suppressions WHERE contact_id=$1", [id])).rowCount) return "EMAIL_SUPPRESSED";
    const address = unseal(this.config, c.ciphertext, id).address;
    if (!this.settings.approvedTestEmails.map(email).includes(address)) return "EMAIL_TEST_RECIPIENT_NOT_APPROVED";
    return { contact: c, address };
  }
  async render(contactId, response) {
    const eligible = await this.store.tx(db => this.eligible(db, contactId));
    if (typeof eligible === "string") throw fault(eligible, 403);
    if (!this.settings.mailingAddress || !this.settings.from || !/^https:\/\//.test(this.settings.origin) || this.settings.origin.includes("UNCONFIGURED")) throw fault("MARKETING_SENDER_CONFIGURATION_REQUIRED", 403);
    if (!isGrounded(response)) throw fault("GROUNDED_RESPONSE_REQUIRED", 422);
    const token = await this.unsubscribeToken(contactId), url = new URL("/p2/email/unsubscribe/" + token, this.settings.origin).toString();
    const body = response.disclosure + "\n\n" + response.body;
    return { from: this.settings.from, to: [eligible.address], subject: "Your Nails by Divya update",
      text: body + "\n\nNails by Divya\n" + this.settings.mailingAddress + "\nUnsubscribe: " + url,
      html: `<html lang="en"><body><p>${escapeHtml(body).replace(/\n/g, "<br>")}</p><hr><p>Nails by Divya<br>${escapeHtml(this.settings.mailingAddress)}</p><a href="${escapeHtml(url)}">Unsubscribe</a></body></html>`,
      headers: { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      tags: [{ name: "stream", value: "nbd-marketing" }], sendAllowed: false };
  }
  async stage(contactId, response, workflowId) {
    if (typeof workflowId !== "string" || !/^[a-f0-9-]{36}$/.test(workflowId)) throw fault("REVIEWED_WORKFLOW_REQUIRED");
    const dedupe = identity(this.config, "marketing_outbox", contactId, workflowId);
    const prior = (await this.store.pool.query("SELECT id FROM nbd_ai.outbox WHERE dedupe_key=$1", [dedupe])).rows[0];
    if (prior) return { id: prior.id, sendAllowed: false };
    const rendered = await this.render(contactId, response), id = crypto.randomUUID();
    return this.store.tx(async db => {
      await db.query("SELECT pg_advisory_xact_lock(742910487)");
      const eligible = await this.eligible(db, contactId);
      if (typeof eligible === "string") throw fault(eligible, 403);
      const workflow = (await db.query("SELECT * FROM nbd_ai.workflows WHERE id=$1 AND subject_id=$2 AND status='review'", [workflowId, eligible.contact.subject_id])).rows[0];
      if (!workflow) throw fault("REVIEWED_WORKFLOW_REQUIRED", 403);
      const result = await db.query(`INSERT INTO nbd_ai.outbox(id,channel,purpose,recipient_digest,dedupe_key,ciphertext)
        VALUES($1,'email','marketing',$2,$3,$4) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
      [id, contactId, dedupe, seal(this.config, { ...rendered, idempotencyKey: "nbd-marketing/" + id }, id)]);
      const saved = result.rowCount ? id : (await db.query("SELECT id FROM nbd_ai.outbox WHERE dedupe_key=$1", [dedupe])).rows[0].id;
      await this.store.audit(db, "MARKETING_STAGED_FOR_REVIEW", "operator");
      return { id: saved, sendAllowed: false };
    });
  }
  async webhook(raw, headers) {
    if (!verifySvix(raw, headers, this.settings.webhookSecret)) throw fault("INVALID_RESEND_SIGNATURE", 401);
    let payload; try { payload = JSON.parse(raw.toString("utf8")); } catch { throw fault("INVALID_JSON"); }
    const kinds = ["email.sent", "email.delivered", "email.bounced", "email.complained", "email.suppressed", "email.failed", "email.delivery_delayed"];
    if (!kinds.includes(payload.type) || typeof payload.data?.email_id !== "string") return { status: "ignored" };
    const timestamp = payload.created_at;
    if (!Number.isFinite(Date.parse(timestamp)) || Date.parse(timestamp) > Date.now() + 300000) throw fault("INVALID_DELIVERY_TIMESTAMP");
    return this.store.tx(async db => {
      await db.query("SELECT pg_advisory_xact_lock(742910487)");
      // Only this marketing outbox namespace is touched. Auth emails have no matching row and are ignored.
      const row = (await db.query("SELECT * FROM nbd_ai.outbox WHERE channel='email' AND provider_id=$1 FOR UPDATE", [payload.data.email_id])).rows[0];
      if (!row) return { status: "ignored" };
      const inserted = await db.query("INSERT INTO nbd_ai.delivery_events(id,outbox_id,type,provider_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
        [identity(this.config, "resend_event", headers["svix-id"]), row.id, payload.type, timestamp]);
      if (!inserted.rowCount) return { status: "duplicate" };
      if (payload.type === "email.delivered") await db.query("UPDATE nbd_ai.outbox SET status='delivered' WHERE id=$1 AND status NOT IN ('read','suppressed')", [row.id]);
      if (payload.type === "email.failed") await db.query("UPDATE nbd_ai.outbox SET status='failed' WHERE id=$1 AND status NOT IN ('delivered','read','suppressed')", [row.id]);
      if (["email.bounced", "email.complained", "email.suppressed"].includes(payload.type)) {
        const soft = payload.type === "email.bounced" && payload.data.bounce?.type === "Transient";
        const count = soft ? (await db.query("UPDATE nbd_ai.email_contacts SET soft_bounces=soft_bounces+1 WHERE id=$1 RETURNING soft_bounces", [row.recipient_digest])).rows[0].soft_bounces : 0;
        const permanent = !soft;
        const reason = soft ? "soft_bounce" : payload.type === "email.complained" ? "complaint" :
          payload.type === "email.suppressed" || payload.data.bounce?.type !== "Permanent" ? "provider_suppressed" : "hard_bounce";
        await db.query("UPDATE nbd_ai.outbox SET status='failed' WHERE id=$1 AND status NOT IN ('delivered','read','suppressed')", [row.id]);
        if (!soft || count >= 3) {
          await db.query(`INSERT INTO nbd_ai.email_suppressions(contact_id,reason,permanent) VALUES($1,$2,$3)
            ON CONFLICT(contact_id) DO UPDATE SET reason=CASE WHEN nbd_ai.email_suppressions.permanent THEN nbd_ai.email_suppressions.reason ELSE EXCLUDED.reason END,
            permanent=nbd_ai.email_suppressions.permanent OR EXCLUDED.permanent`, [row.recipient_digest, reason, permanent]);
          await db.query("UPDATE nbd_ai.email_contacts SET confirmed_at=null,version=version+1 WHERE id=$1", [row.recipient_digest]);
          await db.query("UPDATE nbd_ai.outbox SET status='suppressed' WHERE channel='email' AND recipient_digest=$1 AND status IN ('review','failed','accepted')", [row.recipient_digest]);
        }
      }
      await this.store.audit(db, "MARKETING_DELIVERY_RECORDED", "ingress");
      return { status: "recorded" };
    });
  }
}
module.exports = { EmailMarketing, verifySvix, email };
