'use strict';
const crypto=require('node:crypto');
const {fault}=require('../config.cjs'),{unseal}=require('../security.cjs');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function createReviewBridge({operator,store,config}){
 const {PublicFacts}=require('../phase3b/intelligence.cjs'),facts=new PublicFacts(config,{ttlMs:0});
 async function coreRow(id){return (await store.pool.query(`SELECT i.*,d.ciphertext AS draft_ciphertext,c.state,c.support_consent,c.version,c.last_customer_at
  FROM nbd_ai.divv2_events v JOIN nbd_ai.inbox i ON i.id=v.event_id JOIN nbd_ai.conversations c ON c.id=i.conversation_id
  LEFT JOIN nbd_ai.drafts d ON d.event_id=i.id WHERE i.id=$1 AND c.channel='website'`,[id])).rows[0];}
 async function validate(row){
  if(!row?.draft_ciphertext||!row.ciphertext||new Date(row.expires_at)<=new Date())throw fault('CORE_DRAFT_UNAVAILABLE',409);
  const d=unseal(config,row.draft_ciphertext,row.id),copy={...d};delete copy.digest;
  if(d.renderer!=='divv2-conversation-v2'||d.provider!=='deterministic'||d.digest!==hash(copy)||d.sendAllowed!==false||!Array.isArray(d.claims)||JSON.stringify(d.claims)!==JSON.stringify(d.commercialClaims))throw fault('CORE_DRAFT_PROVENANCE_REJECTED',409);
  const productClaims=d.claims.filter(c=>['unit_price','availability'].includes(c.kind)),serviceClaims=d.claims.filter(c=>c.kind==='service_price');
  if(productClaims.length+serviceClaims.length!==d.claims.length)throw fault('CORE_CLAIM_NOT_ALLOWED',409);
  let catalogue;
  if(productClaims.length||(d.products||[]).length){catalogue=await facts.load('catalogue');for(const c of productClaims){const p=catalogue.products.find(p=>p.sku===c.sku);if(!p||c.value!==(c.kind==='unit_price'?p.effectivePrice:p.isAvailable))throw fault('COMMERCIAL_FACTS_CHANGED',409);}}
  for(const card of d.products||[]){const p=catalogue?.products.find(p=>p.sku===card.sku);if(!p||card.name!==p.name||card.imageUrl!==p.imageUrl||card.url!==p.url||card.unitPrice!==p.effectivePrice||card.currency!=='INR'||card.available!==p.isAvailable)throw fault('COMMERCIAL_FACTS_CHANGED',409);}
  if(serviceClaims.length){const s=await facts.load('services');for(const c of serviceClaims)if(s.services.find(x=>x.id===c.id)?.effectivePrice!==c.value)throw fault('COMMERCIAL_FACTS_CHANGED',409);}
  return d;
 }
 const bridge=Object.create(operator);
 bridge.stagingMetrics=async()=>{const r=(await store.pool.query("SELECT count(*) FILTER(WHERE status='pending')::int AS pending,count(*) FILTER(WHERE status='approved')::int AS approved FROM nbd_operator4.core_reviews")).rows[0];return {pendingReviews:r.pending,approvedReviews:r.approved};};
 bridge.overview=async()=>{const result=await operator.overview(),rows=(await store.pool.query('SELECT event_id,digest,status FROM nbd_operator4.core_reviews')).rows,byId=new Map(rows.map(r=>[r.event_id,r]));return {...result,inbox:result.inbox.map(i=>{const r=byId.get(i.id);return r?{...i,review_status:r.status,digest:r.digest,workflow:'website_core_staging'}:i;})};};
 bridge.review=async id=>{const result=await operator.review(id),core=await coreRow(id);if(!core)return result;const review=(await store.pool.query('SELECT * FROM nbd_operator4.core_reviews WHERE event_id=$1',[id])).rows[0];return {...result,reviewStatus:review?.status||'unprepared',digest:review?.digest||result.draft?.digest,workflow:'website_core_staging',transportEligible:false};};
 bridge.buildDraft=async id=>{
  const row=await coreRow(id);if(!row)return operator.buildDraft(id);const d=await validate(row);
  await store.tx(async db=>{const live=(await db.query('SELECT c.version,d.ciphertext FROM nbd_ai.conversations c JOIN nbd_ai.inbox i ON i.conversation_id=c.id JOIN nbd_ai.drafts d ON d.event_id=i.id WHERE i.id=$1 FOR UPDATE OF c,d',[id])).rows[0];
   if(!live||live.version!==row.version||live.ciphertext!==row.draft_ciphertext)throw fault('DRAFT_CONSENT_OR_VERSION_CHANGED',409);
   await db.query(`INSERT INTO nbd_operator4.core_reviews(event_id,digest,conversation_version) VALUES($1,$2,$3)
    ON CONFLICT(event_id) DO UPDATE SET digest=$2,conversation_version=$3,status='pending',created_at=now(),approved_at=null`,[id,d.digest,row.version]);
   await store.audit(db,'WEBSITE_CORE_DRAFT_REVALIDATED','operator',row.conversation_id,id);
  });return bridge.review(id);
 };
 bridge.approveDraft=async(id,digest,evidence)=>{
  const row=await coreRow(id);if(!row)return operator.approveDraft(id,digest,evidence);
  if(typeof evidence!=='string'||evidence.length<8||evidence.length>500)throw fault('EVIDENCE_REQUIRED');const d=await validate(row);
  return store.tx(async db=>{
   const r=(await db.query(`SELECT r.*,c.state,c.support_consent,c.version,c.last_customer_at,i.provider_at,i.sequence,d.ciphertext FROM nbd_operator4.core_reviews r
    JOIN nbd_ai.inbox i ON i.id=r.event_id JOIN nbd_ai.conversations c ON c.id=i.conversation_id JOIN nbd_ai.drafts d ON d.event_id=i.id WHERE i.id=$1 FOR UPDATE OF c,r,d`,[id])).rows[0];
   if(!r||r.digest!==digest||d.digest!==digest||r.ciphertext!==row.draft_ciphertext||r.state!=='active'||!r.support_consent||r.version!==r.conversation_version)throw fault('DRAFT_CONSENT_OR_VERSION_CHANGED',409);
   if(Date.now()-new Date(r.created_at)>900000||+new Date(r.provider_at)!==+new Date(r.last_customer_at)||(await db.query('SELECT 1 FROM nbd_ai.inbox WHERE conversation_id=$1 AND sequence>$2 LIMIT 1',[row.conversation_id,r.sequence])).rowCount)throw fault('DRAFT_STALE',409);
   await db.query("UPDATE nbd_operator4.core_reviews SET status='approved',approved_at=now() WHERE event_id=$1",[id]);await store.audit(db,'WEBSITE_CORE_STAGING_APPROVED','operator',row.conversation_id,id);
   return {eventId:id,digest,reviewStatus:'approved',scope:'website_core_staging',outboxCreated:false,sendAllowed:false};
  });
 };
 return bridge;
}
module.exports={createReviewBridge};
