"use strict";

const crypto = require("node:crypto");
const { fault } = require("./config.cjs");
const { identity, seal, unseal } = require("./security.cjs");

class Store {
  constructor(pool, config) { this.pool = pool; this.config = config; }
  async tx(fn) {
    const db = await this.pool.connect();
    try { await db.query("BEGIN"); const result = await fn(db); await db.query("COMMIT"); return result; }
    catch (e) { await db.query("ROLLBACK"); throw e; }
    finally { db.release(); }
  }
  async audit(db, code, actor, c = null, e = null) {
    await db.query("INSERT INTO nbd_ai.audit(code,actor,conversation_id,event_id) VALUES($1,$2,$3,$4)", [code, actor, c, e]);
  }
  async quota(db, bucket, limit) {
    const { rowCount } = await db.query(`INSERT INTO nbd_ai.quota(bucket,period,used)
      VALUES($1,date_trunc('minute',now()),1) ON CONFLICT(bucket,period)
      DO UPDATE SET used=nbd_ai.quota.used+1 WHERE nbd_ai.quota.used < $2 RETURNING used`, [bucket, limit]);
    if (!rowCount) throw fault("RATE_LIMITED", 429);
  }
  async accountInbound(db, e) {
    // The new inbox row is already visible to this statement and the conversation
    // is locked. Count BOTH successful upserts or abort the entire ingress batch.
    // Keep the backlog snapshot after the advisory lock (and after deduplication).
    const {rows:[gate]} = await db.query(`WITH backlog AS (
        SELECT EXISTS(SELECT 1 FROM nbd_ai.inbox WHERE status IN ('pending','processing')
          OFFSET 1000 LIMIT 1) AS overloaded
      ), charged AS (
        INSERT INTO nbd_ai.quota(bucket,period,used)
        SELECT bucket,date_trunc('minute',now()),1
        FROM (VALUES ('inbound:' || $1::text),('inbound:global')) AS limits(bucket)
        WHERE NOT (SELECT overloaded FROM backlog)
        ON CONFLICT(bucket,period) DO UPDATE SET used=nbd_ai.quota.used+1
        WHERE nbd_ai.quota.used < CASE WHEN EXCLUDED.bucket='inbound:global' THEN 100 ELSE 10 END
        RETURNING bucket
      ), admitted AS (
        UPDATE nbd_ai.conversations
          SET last_customer_at=GREATEST(last_customer_at,$2::timestamptz),
              state=CASE WHEN $3 THEN 'human' ELSE state END,
              version=version+CASE WHEN $3 THEN 1 ELSE 0 END
        WHERE id=$1 AND (SELECT count(*) FROM charged)=2 RETURNING id
      ), logged AS (
        INSERT INTO nbd_ai.audit(code,actor,conversation_id,event_id)
        SELECT CASE WHEN $3 THEN 'UNSUPPORTED_EVENT_HANDOFF' ELSE 'EVENT_ACCEPTED' END,
          'ingress',id,$4 FROM admitted RETURNING id
      )
      SELECT overloaded,EXISTS(SELECT 1 FROM logged) AS ok FROM backlog`,
      [e.conversationId, e.customerInitiated === false ? null : e.providerAt, e.kind === "unsupported", e.id]);
    if (gate.overloaded) throw fault("INBOX_BACKLOG_FULL", 503);
    if (!gate.ok) throw fault("RATE_LIMITED", 429);
  }
  async ingest(events) {
    // Entire provider batch commits before HTTP acknowledgement. Duplicate IDs never rerun controls.
    return this.tx(async db => {
      await db.query("SELECT pg_advisory_xact_lock(742910483)");
      let accepted = 0;
      for (const e of [...events].sort((a, b) => a.conversationId.localeCompare(b.conversationId) || a.providerAt.localeCompare(b.providerAt) || a.id.localeCompare(b.id))) {
        await db.query(`INSERT INTO nbd_ai.conversations(id,channel,last_customer_at) VALUES($1,$2,$3)
          ON CONFLICT(id) DO NOTHING`, [e.conversationId, e.channel, e.customerInitiated === false ? "1970-01-01T00:00:00Z" : e.providerAt]);
        // A scalar subquery locks the parent before the insert, even on replay.
        const { rowCount } = await db.query(`INSERT INTO nbd_ai.inbox(id,conversation_id,kind,ciphertext,provider_at)
          VALUES($1,(SELECT id FROM nbd_ai.conversations WHERE id=$2 FOR UPDATE),$3,$4,$5)
          ON CONFLICT(id) DO NOTHING RETURNING id`,
        [e.id, e.conversationId, e.kind, seal(this.config, { text: e.text }, e.id), e.providerAt]);
        if (!rowCount) continue;
        // Control events bypass traffic quotas so an opt-out/takeover is never lost to throttling.
        if (["text", "unsupported"].includes(e.kind)) {
          await this.accountInbound(db, e);
          accepted++;
          continue;
        }
        if (e.customerInitiated !== false) await db.query(`UPDATE nbd_ai.conversations SET last_customer_at=GREATEST(last_customer_at,$2)
          WHERE id=$1`, [e.conversationId, e.providerAt]);
        if (e.kind === "stop") {
          await db.query(`UPDATE nbd_ai.conversations SET state='blocked',support_consent=false,
            marketing_consent=false,version=version+1 WHERE id=$1`, [e.conversationId]);
          for (const purpose of ["support", "marketing"]) await db.query(`INSERT INTO nbd_ai.consent_events
            (conversation_id,purpose,granted,evidence_digest) VALUES($1,$2,false,$3)`, [e.conversationId, purpose, e.id]);
        } else if (e.kind === "human") {
          await db.query("UPDATE nbd_ai.conversations SET state='human',version=version+1 WHERE id=$1", [e.conversationId]);
        }
        await this.audit(db, e.kind === "stop" ? "CUSTOMER_OPT_OUT" : "HUMAN_TAKEOVER", "ingress", e.conversationId, e.id);
        accepted++;
      }
      return { accepted, duplicates: events.length - accepted };
    });
  }
  async control(conversationId, action, evidence) {
    if (!/^[a-f0-9]{64}$/.test(conversationId) || typeof evidence !== "string" || evidence.length < 8 || evidence.length > 500) throw fault("EVIDENCE_REQUIRED");
    if (!["support_grant", "support_revoke", "takeover", "resume"].includes(action)) throw fault("ACTION_NOT_ALLOWED", 403);
    return this.tx(async db => {
      const c = (await db.query("SELECT * FROM nbd_ai.conversations WHERE id=$1 FOR UPDATE", [conversationId])).rows[0];
      if (!c) throw fault("CONVERSATION_NOT_FOUND", 404);
      if (action === "resume" && (!c.support_consent || c.state === "blocked")) throw fault("FRESH_SUPPORT_CONSENT_REQUIRED", 409);
      if (action.startsWith("support_")) {
        const grant = action === "support_grant";
        await db.query(`UPDATE nbd_ai.conversations SET support_consent=$2,
          state=CASE WHEN $2 THEN state ELSE 'blocked' END,version=version+1 WHERE id=$1`, [conversationId, grant]);
        await db.query(`INSERT INTO nbd_ai.consent_events(conversation_id,purpose,granted,evidence_digest)
          VALUES($1,'support',$2,$3)`, [conversationId, grant, identity(this.config, "consent_evidence", evidence)]);
        // A fresh consent grant releases a previous opt-out into human review, never directly into automation.
        if (grant && c.state === "blocked") await db.query("UPDATE nbd_ai.conversations SET state='human' WHERE id=$1", [conversationId]);
      } else await db.query("UPDATE nbd_ai.conversations SET state=$2,version=version+1 WHERE id=$1", [conversationId, action === "takeover" ? "human" : "active"]);
      await this.audit(db, { support_grant: "SUPPORT_CONSENT_GRANTED", support_revoke: "SUPPORT_CONSENT_REVOKED", takeover: "HUMAN_TAKEOVER", resume: "OPERATOR_RESUMED" }[action], "operator", conversationId);
      return { status: "recorded" };
    });
  }
  async claim() {
    return this.tx(async db => {
      // Lock the conversation first: two workers cannot claim different messages in the same conversation.
      const candidate = (await db.query(`SELECT c.id AS conversation_id,e.id FROM nbd_ai.conversations c
        JOIN LATERAL (SELECT id,available_at,sequence FROM nbd_ai.inbox
          WHERE conversation_id=c.id AND status IN ('pending','processing') ORDER BY sequence LIMIT 1) e ON true
        WHERE e.available_at <= now() AND NOT EXISTS (SELECT 1 FROM nbd_ai.inbox x
          WHERE x.conversation_id=c.id AND x.status='processing' AND x.lease_until > now())
        ORDER BY e.sequence FOR UPDATE OF c SKIP LOCKED LIMIT 1`)).rows[0];
      if (!candidate) return null;
      const job = (await db.query(`UPDATE nbd_ai.inbox SET status=CASE WHEN attempts>=3 THEN 'dead' ELSE 'processing' END,
        attempts=CASE WHEN attempts>=3 THEN attempts ELSE attempts+1 END,lease_id=$2,lease_until=now()+interval '60 seconds' WHERE id=$1 RETURNING *`, [candidate.id, crypto.randomUUID()])).rows[0];
      if (job.status === "dead") {
        await this.audit(db, "RETRY_EXHAUSTED", "worker", job.conversation_id, job.id);
        return null;
      }
      const c = (await db.query("SELECT * FROM nbd_ai.conversations WHERE id=$1", [job.conversation_id])).rows[0];
      let text;
      try { text = job.ciphertext ? unseal(this.config, job.ciphertext, job.id).text : ""; }
      catch {
        await db.query("UPDATE nbd_ai.inbox SET status='dead',lease_id=null,lease_until=null WHERE id=$1", [job.id]);
        await this.audit(db, "PAYLOAD_DECRYPTION_FAILED", "worker", job.conversation_id, job.id);
        return null;
      }
      return { ...job, conversationVersion: c.version, canProcess: c.state === "active" && c.support_consent,
        text };
    });
  }
  async authorize(db, claims) {
    const c = (await db.query(`SELECT c.* FROM nbd_ai.conversations c JOIN nbd_ai.inbox e ON e.conversation_id=c.id
      WHERE c.id=$1 AND c.version=$2 AND e.id=$3 AND e.lease_id=$4 AND e.status='processing'
      AND e.lease_until > now() AND e.expires_at > now() AND e.provider_at > now()-interval '24 hours'
      FOR UPDATE OF c`, [claims.c, claims.v, claims.e, claims.l])).rows[0];
    if (!c || c.state !== "active" || !c.support_consent) throw fault("CAPABILITY_REVOKED", 403);
    return c;
  }
  async finish(job, draft) {
    return this.tx(async db => {
      // Match ingress/claim lock order to avoid takeover/finish deadlocks.
      const c = (await db.query("SELECT * FROM nbd_ai.conversations WHERE id=$1 FOR UPDATE", [job.conversation_id])).rows[0];
      const e = (await db.query(`SELECT * FROM nbd_ai.inbox WHERE id=$1 AND status='processing'
        AND lease_id=$2 AND lease_until > now() FOR UPDATE`, [job.id, job.lease_id])).rows[0];
      if (!e) throw fault("LEASE_LOST", 409);
      const allowed = c.state === "active" && c.support_consent && c.version === job.conversationVersion &&
        new Date(e.expires_at) > new Date() && new Date(e.provider_at).getTime() > Date.now() - 86400000 && draft;
      if (allowed) await db.query(`INSERT INTO nbd_ai.drafts(event_id,conversation_id,ciphertext)
        VALUES($1,$2,$3) ON CONFLICT(event_id) DO NOTHING`, [job.id, c.id, seal(this.config, draft, job.id)]);
      await db.query("UPDATE nbd_ai.inbox SET status='done',lease_id=null,lease_until=null WHERE id=$1", [job.id]);
      await this.audit(db, allowed ? "DRY_RUN_DRAFT_RECORDED" : "AUTOMATION_SUPPRESSED", "worker", c.id, job.id);
      return { status: allowed ? "drafted" : "suppressed", eventId: job.id, mode: "dry-run" };
    });
  }
  async fail(job) {
    return this.tx(async db => {
      const result = await db.query(`UPDATE nbd_ai.inbox SET status=CASE WHEN attempts>=3 THEN 'dead' ELSE 'pending' END,
        available_at=now()+make_interval(secs=>LEAST(300,power(2,attempts)::integer)),lease_id=null,lease_until=null
        WHERE id=$1 AND status='processing' AND lease_id=$2 AND lease_until>now() RETURNING status`, [job.id, job.lease_id]);
      if (result.rowCount) await this.audit(db, result.rows[0].status === "dead" ? "RETRY_EXHAUSTED" : "RETRY_SCHEDULED", "worker", job.conversation_id, job.id);
    });
  }
  async prune() {
    return this.tx(async db => {
      const drafts = await db.query(`DELETE FROM nbd_ai.drafts d USING nbd_ai.inbox e WHERE d.event_id=e.id AND e.expires_at<now()`);
      const messages = await db.query("UPDATE nbd_ai.inbox SET ciphertext=null WHERE expires_at<now() AND ciphertext IS NOT NULL");
      await db.query("DELETE FROM nbd_ai.quota WHERE period<now()-interval '1 day'");
      await this.audit(db, "RETENTION_PRUNED", "operator");
      return { drafts: drafts.rowCount, messages: messages.rowCount };
    });
  }
}
module.exports = { Store };
