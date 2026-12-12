"use strict";
const crypto = require("node:crypto");
const { PromotionEngine } = require("../../promotions/engine.cjs");
const { UUID, validateRule, fail } = require("../../promotions/rules.cjs");
const { createCommercialAdapters } = require("./shared-facts.cjs");

function stable(v) { return Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])) : v; }
function freeze(v) { if(v && typeof v === "object" && !Object.isFrozen(v)){Object.values(v).forEach(freeze);Object.freeze(v);}return v; }
const hash = v=>crypto.createHash("sha256").update(JSON.stringify(stable(v))).digest("hex");
function object(v) { return v && typeof v === "object" && !Array.isArray(v); }
function checkedTerms(definition) {
  if(!object(definition) || Buffer.byteLength(JSON.stringify(definition))>24576) throw fail("INVALID_PROMOTION_RULE");
  const r=validateRule(definition);
  if(!Object.hasOwn(definition,"coupon")) throw fail("BUSINESS_POLICY_REQUIRED");
  if(r.name!==r.name.trim() || /[<>\u0000-\u001f\u007f]/.test(r.name)) throw fail("INVALID_PROMOTION_NAME");
  return r;
}
function view(row) {
  let definition,validation;
  try { definition=checkedTerms(row.definition);validation="VALID_EXPLICIT_TERMS"; }
  catch { definition=null;validation="LEGACY_DRAFT_REQUIRES_EXPLICIT_TERMS"; }
  return freeze({id:row.id,revision:row.version,active:row.active,status:row.active?"EXISTING_ACTIVE_READ_ONLY":"INACTIVE_PROPOSAL",definition,validation,
    businessApprovalRequired:!row.active,canActivate:false,createdAt:new Date(row.created_at).toISOString()});
}

class PromotionConsole {
  #proofs=new WeakMap();
  constructor({pool,identityKey,engine,clock=()=>Date.now(),proofTtlMs=300000,allowRemoteInactiveProposals=false}) {
    if(!pool || typeof pool.connect!=="function" || typeof identityKey!=="string" || identityKey.length<32 || !Number.isInteger(proofTtlMs) || proofTtlMs<1000 || proofTtlMs>300000) throw fail("INVALID_PROMOTION_CONSOLE_CONFIGURATION");
    this.pool=pool;this.key=identityKey;this.engine=engine||new PromotionEngine(pool,{identityKey});this.clock=clock;this.ttl=proofTtlMs;
    const options=pool.options||{};let host=options.host,database=options.database;
    if(options.connectionString){try{const u=new URL(options.connectionString);host=u.hostname;database=decodeURIComponent(u.pathname.slice(1));}catch{throw fail("PROMOTION_CONSOLE_LOCAL_TEST_DATABASE_REQUIRED",403);}}
    if(!allowRemoteInactiveProposals&&(!["127.0.0.1","localhost","[::1]","::1"].includes(host)||!/^(checkout_\d+|nbd_ai_test[\w-]*)$/.test(database||"")))throw fail("PROMOTION_CONSOLE_LOCAL_TEST_DATABASE_REQUIRED",403);
  }
  // This method is a server composition hook, never an HTTP endpoint or body mapper.
  issueProof({userId,sessionId}) {
    if(!UUID.test(userId||"") || typeof sessionId!=="string" || sessionId.length<16 || sessionId.length>256) throw fail("AUTHENTICATED_ADMIN_REQUIRED",401);
    const proof=Object.freeze({kind:"nbd-promotion-console-proof"});
    this.#proofs.set(proof,{userId,sessionDigest:this.digest("session",sessionId),expiresAt:this.clock()+this.ttl});return proof;
  }
  revokeProof(proof) { if(object(proof)) this.#proofs.delete(proof); }
  digest(...v) { return crypto.createHmac("sha256",this.key).update(JSON.stringify(stable(v))).digest("hex"); }
  async transaction(fn) {
    for(let attempt=0;;attempt++){
      const db=await this.pool.connect();
      try{await db.query("BEGIN ISOLATION LEVEL SERIALIZABLE");const result=await fn(db);await db.query("COMMIT");return result;}
      catch(e){await db.query("ROLLBACK");if(e.code!=="40001"||attempt>=2)throw e;}
      finally{db.release();}
    }
  }
  // Serializable reads avoid granting UPDATE to lock business tables. Conflicts abort.
  async authorize(db,proof) {
    const p=object(proof)?this.#proofs.get(proof):null;
    if(!p || p.expiresAt<=this.clock()) throw fail("AUTHENTICATED_ADMIN_REQUIRED",401);
    const allowed=await db.query(`SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id
      JOIN role_permissions rp ON rp.role_id=ur.role_id WHERE u.id=$1 AND u.is_active=true AND rp.permission_id='discounts:manage'
      ORDER BY ur.role_id LIMIT 1`,[p.userId]);
    if(!allowed.rowCount) throw fail("PROMOTION_MANAGEMENT_FORBIDDEN",403);
    return {...p,actorDigest:this.digest("admin",p.userId)};
  }
  async list(proof,{limit=50,afterId}={}) {
    if(!Number.isInteger(limit)||limit<1||limit>100||(afterId!==undefined&&!UUID.test(afterId)))throw fail("INVALID_PROMOTION_LIST");
    return this.transaction(async db=>{await this.authorize(db,proof);const rows=(await db.query("SELECT * FROM nbd_promotions.rules WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2",[afterId||null,limit+1])).rows;
      return freeze({items:rows.slice(0,limit).map(view),nextId:rows.length>limit?rows[limit-1].id:null,activationEnabled:false});});
  }
  async get(proof,id) {
    if(!UUID.test(id||""))throw fail("INVALID_PROMOTION_ID");
    return this.transaction(async db=>{await this.authorize(db,proof);const row=(await db.query("SELECT * FROM nbd_promotions.rules WHERE id=$1",[id])).rows[0];if(!row)throw fail("PROMOTION_NOT_FOUND",404);return view(row);});
  }
  async audit(proof,{ruleId,limit=50}={}) {
    if((ruleId!==undefined&&!UUID.test(ruleId)) || !Number.isInteger(limit)||limit<1||limit>100)throw fail("INVALID_AUDIT_QUERY");
    return this.transaction(async db=>{await this.authorize(db,proof);return freeze({events:(await db.query(`SELECT id::text,action,rule_id AS "ruleId",revision,before_digest AS "beforeDigest",after_digest AS "afterDigest",event_digest AS "eventDigest",created_at AS "createdAt"
      FROM nbd_promotion_console.audit WHERE ($1::uuid IS NULL OR rule_id=$1) ORDER BY id DESC LIMIT $2`,[ruleId||null,limit])).rows});});
  }
  async validateReferences(db,r,id) {
    const skus=[...new Set([...r.eligibleSkus,...r.excludedSkus])],categories=r.eligibleCategories,otherRules=[...new Set([...r.allowedWith,...r.excludedWith])];
    if(skus.length && (await db.query("SELECT sku FROM products WHERE sku=ANY($1::text[])",[skus])).rowCount!==skus.length)throw fail("UNKNOWN_PROMOTION_PRODUCT");
    if(categories.length && (await db.query("SELECT id FROM product_categories WHERE id=ANY($1::text[])",[categories])).rowCount!==categories.length)throw fail("UNKNOWN_PROMOTION_CATEGORY");
    if(otherRules.includes(id))throw fail("SELF_REFERENCING_PROMOTION");
    if(otherRules.length && (await db.query("SELECT id FROM nbd_promotions.rules WHERE id=ANY($1::uuid[])",[otherRules])).rowCount!==otherRules.length)throw fail("UNKNOWN_STACKING_PROMOTION");
  }
  create(proof,input) { return this.edit(proof,"CREATE_INACTIVE",input); }
  update(proof,input) { return this.edit(proof,"UPDATE_INACTIVE",input); }
  async edit(proof,action,input) {
    const updating=action==="UPDATE_INACTIVE",allowed=updating?["id","expectedRevision","definition","idempotencyKey"]:["definition","idempotencyKey"];
    if(!object(input)||Object.keys(input).some(k=>!allowed.includes(k))||typeof input.idempotencyKey!=="string"||!/^[a-zA-Z0-9_-]{8,128}$/.test(input.idempotencyKey)||
      (updating&&(!UUID.test(input.id||"")||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1)))throw fail("INVALID_PROMOTION_EDIT");
    const definition=checkedTerms(input.definition),requestDigest=hash({action,...input,definition}),keyDigest=this.digest("edit_key",input.idempotencyKey);
    return this.transaction(async db=>{
      const actor=await this.authorize(db,proof);
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[actor.actorDigest+keyDigest]);
      const prior=(await db.query("SELECT request_digest,result FROM nbd_promotion_console.receipts WHERE actor_digest=$1 AND key_digest=$2",[actor.actorDigest,keyDigest])).rows[0];
      if(prior){if(prior.request_digest!==requestDigest)throw fail("IDEMPOTENCY_KEY_CONFLICT",409);return freeze({...prior.result,isDuplicate:true});}
      await this.validateReferences(db,definition,input.id);
      let row,beforeDigest=null;
      if(updating){
        const priorRow=(await db.query("SELECT * FROM nbd_promotions.rules WHERE id=$1 FOR UPDATE",[input.id])).rows[0];
        if(!priorRow)throw fail("PROMOTION_NOT_FOUND",404);
        if(priorRow.active)throw fail("ACTIVE_PROMOTION_READ_ONLY",409);
        if(priorRow.version!==input.expectedRevision)throw fail("PROMOTION_REVISION_CONFLICT",409);
        beforeDigest=hash(priorRow.definition);
        row=(await db.query("UPDATE nbd_promotions.rules SET definition=$2,version=version+1 WHERE id=$1 AND active=false RETURNING *",[input.id,JSON.stringify(definition)])).rows[0];
      }else{
        // Reuse engine draft semantics through a pool facade in this same transaction.
        const drafts=new PromotionEngine({query:(...args)=>db.query(...args)},{identityKey:this.key});
        const created=await drafts.saveDraft(definition);row=(await db.query("SELECT * FROM nbd_promotions.rules WHERE id=$1",[created.id])).rows[0];
      }
      const afterDigest=hash(definition),eventDigest=this.digest("audit",actor.actorDigest,actor.sessionDigest,action,row.id,row.version,beforeDigest,afterDigest);
      await db.query(`INSERT INTO nbd_promotion_console.audit(actor_digest,session_digest,action,rule_id,revision,before_digest,after_digest,event_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[actor.actorDigest,actor.sessionDigest,action,row.id,row.version,beforeDigest,afterDigest,eventDigest]);
      const result={proposal:view(row),isDuplicate:false};
      await db.query("INSERT INTO nbd_promotion_console.receipts(actor_digest,key_digest,request_digest,result) VALUES($1,$2,$3,$4)",[actor.actorDigest,keyDigest,requestDigest,JSON.stringify(result)]);
      return freeze(result);
    });
  }
  adapters(options) { return createCommercialAdapters(this.engine,options); }
}
module.exports={PromotionConsole,checkedTerms};
