"use strict";
const crypto = require("node:crypto");
const { fault } = require("../config.cjs");
const { identity, seal, unseal } = require("../security.cjs");
const { fallback, classify, textOf } = require("./fallback.cjs");
const { TEST, hash, verifyApproval } = require("./transport.cjs");
const eventId = value => { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw fault("INVALID_EVENT_ID"); return value; };
const outboxId = value => { if (typeof value !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) throw fault("INVALID_OUTBOX_ID"); return value; };
class OperatorService {
  constructor(store, config, { outbound, transport, approvalPublicKey } = {}) {
    this.store = store; this.config = config; this.outbound = outbound; this.transport = transport; this.approvalPublicKey = approvalPublicKey;
  }
  async overview() {
    const inbox = (await this.store.pool.query(`SELECT i.id,i.conversation_id,i.kind,i.status,i.attempts,i.provider_at,c.channel,c.state,c.support_consent,c.version,
      r.status AS review_status,r.intent,r.language,r.outbox_id FROM nbd_ai.inbox i JOIN nbd_ai.conversations c ON c.id=i.conversation_id
      LEFT JOIN nbd_ai.operator_reviews r ON r.event_id=i.id ORDER BY i.sequence DESC LIMIT 100`)).rows;
    const deliveries = (await this.store.pool.query(`SELECT o.id,o.status,o.approved,o.attempts,o.provider_accepted_at,o.created_at,
      EXISTS(SELECT 1 FROM nbd_ai.delivery_events d WHERE d.outbox_id=o.id) AS has_delivery_event FROM nbd_ai.outbox o ORDER BY o.created_at DESC LIMIT 100`)).rows;
    const controls = (await this.store.pool.query("SELECT inference_killed,outbound_killed,marketing_killed FROM nbd_ai.controls WHERE id=true")).rows[0];
    const recentAudit = (await this.store.pool.query("SELECT code,actor,conversation_id,event_id,created_at FROM nbd_ai.audit ORDER BY id DESC LIMIT 100")).rows;
    return { inbox, deliveries, controls, recentAudit, transportDefault: "disabled", inference: "unused", customerData: "local-authenticated-review-only" };
  }
  async review(id) {
    eventId(id);
    const row = (await this.store.pool.query(`SELECT i.*,r.digest,r.intent,r.language,r.status AS review_status,r.outbox_id,c.state,c.support_consent,c.version
      FROM nbd_ai.inbox i JOIN nbd_ai.conversations c ON c.id=i.conversation_id LEFT JOIN nbd_ai.operator_reviews r ON r.event_id=i.id WHERE i.id=$1`, [id])).rows[0];
    if (!row) throw fault("EVENT_NOT_FOUND",404);
    const d = (await this.store.pool.query("SELECT ciphertext FROM nbd_ai.drafts WHERE event_id=$1",[id])).rows[0];
    return { id, conversationId: row.conversation_id, enquiry: unseal(this.config,row.ciphertext,id).text,
      draft: d ? unseal(this.config,d.ciphertext,id) : null, reviewStatus: row.review_status || "unprepared", digest:row.digest,
      conversation: { state:row.state,supportConsent:row.support_consent,version:row.version }, outboxId:row.outbox_id, sendAllowed:false };
  }
  async buildDraft(id) {
    eventId(id);
    await this.store.tx(async db => {
      const i = (await db.query(`SELECT i.*,c.version AS cversion,c.state,c.support_consent FROM nbd_ai.inbox i
        JOIN nbd_ai.conversations c ON c.id=i.conversation_id WHERE i.id=$1 FOR UPDATE OF c,i`,[id])).rows[0];
      if (!i) throw fault("EVENT_NOT_FOUND",404);
      if (i.status === "processing" && new Date(i.lease_until)>new Date()) throw fault("EVENT_WORKER_ACTIVE",409);
      const prior = (await db.query("SELECT * FROM nbd_ai.operator_reviews WHERE event_id=$1 FOR UPDATE",[id])).rows[0];
      if (prior?.outbox_id) throw fault("DRAFT_ALREADY_APPROVED",409);
      if (!prior && (await db.query("SELECT 1 FROM nbd_ai.drafts WHERE event_id=$1",[id])).rowCount) throw fault("DRAFT_EXISTS_OTHER_WORKFLOW",409);
      const text = unseal(this.config,i.ciphertext,id).text;
      const selection = classify(text), draft = fallback(text, selection);
      let version=i.cversion;
      if (draft.requiresHuman && i.state !== "blocked" && (selection.intent === "stop" || i.state !== "human")) {
        const stopped = selection.intent === "stop";
        await db.query("UPDATE nbd_ai.conversations SET state=$2,support_consent=CASE WHEN $3 THEN false ELSE support_consent END,version=version+1 WHERE id=$1",[i.conversation_id,stopped?"blocked":"human",stopped]);
        version++;
        await this.store.audit(db,stopped?"OPERATOR_STOP_DETECTED":"OPERATOR_HUMAN_REQUEST","operator",i.conversation_id,id);
      }
      await db.query(`INSERT INTO nbd_ai.drafts(event_id,conversation_id,ciphertext) VALUES($1,$2,$3)
        ON CONFLICT(event_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext`,[id,i.conversation_id,seal(this.config,draft,id)]);
      await db.query(`INSERT INTO nbd_ai.operator_reviews(event_id,conversation_id,conversation_version,digest,intent,language,status)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(event_id) DO UPDATE SET conversation_version=$3,digest=$4,intent=$5,language=$6,status=$7,created_at=now()`,
        [id,i.conversation_id,version,draft.digest,draft.intent,draft.language,draft.requiresHuman?"suppressed":"pending"]);
      await db.query("UPDATE nbd_ai.inbox SET status='done',lease_id=null,lease_until=null WHERE id=$1",[id]);
      await this.store.audit(db,"OPERATOR_DRAFT_PREPARED","operator",i.conversation_id,id);
    });
    return this.review(id);
  }
  async approveDraft(id,digest,evidence) {
    eventId(id);
    if (typeof evidence!=="string" || evidence.length<8 || evidence.length>500) throw fault("EVIDENCE_REQUIRED");
    return this.store.tx(async db => {
      const r=(await db.query(`SELECT r.*,c.state,c.support_consent,c.version,c.last_customer_at,i.provider_at FROM nbd_ai.operator_reviews r
        JOIN nbd_ai.conversations c ON c.id=r.conversation_id JOIN nbd_ai.inbox i ON i.id=r.event_id WHERE r.event_id=$1 FOR UPDATE OF c,r`,[id])).rows[0];
      if (!r) throw fault("DRAFT_NOT_FOUND",404);
      if (r.digest!==digest || r.status==="suppressed" || r.state!=="active" || !r.support_consent || r.version!==r.conversation_version) throw fault("DRAFT_CONSENT_OR_VERSION_CHANGED",409);
      if (Date.now()-new Date(r.created_at)>900000 || +new Date(r.provider_at)!==+new Date(r.last_customer_at)) throw fault("DRAFT_STALE",409);
      if ((await db.query(`SELECT 1 FROM nbd_ai.inbox newer JOIN nbd_ai.inbox current ON current.id=$1
        WHERE newer.conversation_id=current.conversation_id AND newer.sequence>current.sequence LIMIT 1`,[id])).rowCount) throw fault("DRAFT_STALE",409);
      if (r.outbox_id) return { id:r.outbox_id,sendAllowed:false };
      const route=(await db.query("SELECT * FROM nbd_ai.routes WHERE conversation_id=$1",[r.conversation_id])).rows[0];
      if (!route) throw fault("VERIFIED_ROUTE_REQUIRED",409);
      const target=unseal(this.config,route.ciphertext,r.conversation_id);
      if (target.channel!=="whatsapp" || target.accountId!==TEST.phoneId || target.subjectId!==TEST.recipient) throw fault("TEST_TRANSPORT_BINDING_REJECTED",403);
      const draft=fallback("",{intent:r.intent,language:r.language});
      if (draft.digest!==r.digest) throw fault("FACTS_CHANGED_REVIEW_REQUIRED",409);
      const oid=crypto.randomUUID(), key=identity(this.config,"support_outbox",id);
      const payload={kind:"operator_phase3_deterministic",eventId:id,intent:r.intent,language:r.language,digest:r.digest,textHash:hash(textOf(draft))};
      const inserted=await db.query(`INSERT INTO nbd_ai.outbox(id,conversation_id,conversation_version,route_version,channel,purpose,recipient_digest,dedupe_key,ciphertext,approved)
        VALUES($1,$2,$3,$4,'whatsapp','support',$2,$5,$6,true) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
        [oid,r.conversation_id,r.version,route.version,key,seal(this.config,payload,oid)]);
      if (!inserted.rowCount) throw fault("EVENT_ALREADY_HAS_OUTBOX",409);
      await db.query("UPDATE nbd_ai.operator_reviews SET status='approved',approved_at=now(),outbox_id=$2 WHERE event_id=$1",[id,oid]);
      await this.store.audit(db,"OPERATOR_DRAFT_REVIEW_APPROVED","operator",r.conversation_id,id);
      return { id:oid,text:textOf(draft),textHash:payload.textHash,requiresSeparateOwnerSendApproval:true,sendAllowed:false };
    });
  }
  async dispatch(id,ownerApproval) {
    outboxId(id);
    if (!this.transport || !this.outbound || !this.approvalPublicKey) throw fault("LIVE_TEST_TRANSPORT_DISABLED",403);
    // Check before consuming approval or changing the outbox.
    if (await this.transport.activationProvider()!=="OWNER_APPROVED_SINGLE_TEST_REPLY") throw fault("LIVE_TEST_TRANSPORT_DISABLED",403);
    const ticket=await this.store.tx(async db => {
      await db.query("SELECT c.id FROM nbd_ai.conversations c JOIN nbd_ai.outbox o ON o.conversation_id=c.id WHERE o.id=$1 FOR UPDATE OF c",[id]);
      const row=(await db.query("SELECT *,available_at<=clock_timestamp() AS ready FROM nbd_ai.outbox WHERE id=$1 FOR UPDATE",[id])).rows[0];
      if (!row || row.status!=="review" || row.attempts!==0 || !row.ready) throw fault("OUTBOUND_NOT_DISPATCHABLE",409);
      const policy=await this.outbound.policy(db,row);
      if (typeof policy==="string") throw fault(policy,403);
      const p=unseal(this.config,row.ciphertext,id);
      if (p.kind!=="operator_phase3_deterministic") throw fault("OPERATOR_PAYLOAD_REQUIRED",403);
      const fresh=fallback("",{intent:p.intent,language:p.language}), text=textOf(fresh);
      if (fresh.requiresHuman || fresh.digest!==p.digest || hash(text)!==p.textHash) throw fault("FACTS_CHANGED_REVIEW_REQUIRED",409);
      const r=(await db.query(`SELECT r.created_at,r.digest,i.provider_at,c.last_customer_at FROM nbd_ai.operator_reviews r JOIN nbd_ai.inbox i ON i.id=r.event_id
        JOIN nbd_ai.conversations c ON c.id=r.conversation_id WHERE r.outbox_id=$1`,[id])).rows[0];
      if (!r || Date.now()-new Date(r.created_at)>900000 || +new Date(r.provider_at)!==+new Date(r.last_customer_at) || r.digest!==p.digest) throw fault("DRAFT_STALE",409);
      if ((await db.query(`SELECT 1 FROM nbd_ai.inbox newer JOIN nbd_ai.operator_reviews r ON r.outbox_id=$1
        JOIN nbd_ai.inbox current ON current.id=r.event_id WHERE newer.conversation_id=current.conversation_id AND newer.sequence>current.sequence LIMIT 1`,[id])).rowCount) throw fault("DRAFT_STALE",409);
      const approval=verifyApproval(ownerApproval,{publicKey:this.approvalPublicKey,outboxId:id,text});
      await db.query("INSERT INTO nbd_ai.test_send_approvals(nonce,outbox_id,approval_digest) VALUES($1,$2,$3)",[approval.nonce,id,hash(ownerApproval)]);
      await this.store.quota(db,"whatsapp-test-send",1);
      await db.query("UPDATE nbd_ai.outbox SET status='dispatching',attempts=1,lease_until=now()+interval '30 seconds' WHERE id=$1",[id]);
      await this.store.audit(db,"OWNER_SINGLE_TEST_SEND_RESERVED","operator",row.conversation_id,p.eventId);
      return {row,policy,text,approval};
    });
    try {
      const authorize=async()=>this.store.tx(async db=>{
        verifyApproval(ownerApproval,{publicKey:this.approvalPublicKey,outboxId:id,text:ticket.text});
        const current=(await db.query("SELECT * FROM nbd_ai.outbox WHERE id=$1",[id])).rows[0];
        if (!current || current.status!=="dispatching" || new Date(current.lease_until)<=new Date()) throw fault("DISPATCH_LEASE_EXPIRED",403);
        const p=await this.outbound.policy(db,current);
        if (typeof p==="string") throw fault(p,403);
        const newer=(await db.query(`SELECT 1 FROM nbd_ai.inbox i JOIN nbd_ai.operator_reviews r ON r.event_id=i.id
          JOIN nbd_ai.conversations c ON c.id=r.conversation_id WHERE r.outbox_id=$1 AND i.provider_at=c.last_customer_at
          AND NOT EXISTS(SELECT 1 FROM nbd_ai.inbox newer WHERE newer.conversation_id=i.conversation_id AND newer.sequence>i.sequence)`,[id])).rowCount;
        if (!newer) throw fault("DRAFT_STALE",409);
      });
      const receipt=await this.transport.send({target:ticket.policy.target,text:ticket.text,outboxId:id,ownerApproval,authorize});
      if (!["accepted","failed","unknown"].includes(receipt?.status)) throw fault("INVALID_TRANSPORT_RECEIPT");
      await this.store.tx(async db=>{
        await db.query(`UPDATE nbd_ai.outbox SET status=$2,provider_id=$3,provider_accepted_at=CASE WHEN $2='accepted' THEN now() ELSE null END,
          lease_until=null WHERE id=$1 AND status='dispatching'`,[id,receipt.status,receipt.providerId||null]);
        await this.store.audit(db,"TEST_DISPATCH_"+receipt.status.toUpperCase(),"operator",ticket.row.conversation_id);
      });
      return { id,status:receipt.status,hasProviderReceipt:Boolean(receipt.providerId),automaticRetry:false };
    } catch {
      // Once a dispatch was reserved, uncertainty is never retried automatically.
      await this.store.pool.query("UPDATE nbd_ai.outbox SET status='unknown',lease_until=null WHERE id=$1 AND status='dispatching'",[id]);
      return {id,status:"unknown",automaticRetry:false};
    }
  }
}
module.exports={OperatorService};
