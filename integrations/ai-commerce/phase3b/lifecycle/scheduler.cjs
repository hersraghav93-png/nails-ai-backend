'use strict';
const crypto = require('node:crypto');
const {fault} = require('../../config.cjs');
const {identity,seal,unseal} = require('../../security.cjs');
const FLOW = Object.freeze({cart_updated:'abandoned_cart',product_saved:'saved_product',checkout_started:'incomplete_checkout',customer_registered:'welcome',followup_requested:'followup'});
const DELAYED = new Set(['abandoned_cart','saved_product','incomplete_checkout']);
const BODIES = Object.freeze({
  abandoned_cart:'Need a hand with your cart? Divya’s team can help you choose. Current prices, availability, shipping and your final total are confirmed in checkout.',
  saved_product:'Still deciding on a saved design? Divya’s team can help with sizing and custom design questions. Current prices and availability are confirmed by the catalogue and checkout.',
  incomplete_checkout:'Need help finishing checkout? Divya’s team can assist. Please use the secure website checkout; never send card details in a message. Prices, shipping and the final total are confirmed there.',
  welcome:'Welcome to Nails by Divya. Divya’s team can help you choose press-on nails, measure your size or discuss a custom design. Appointments require confirmation from the team.',
  followup:'Following up on your request for help from Nails by Divya. Divya’s team can help with your enquiry. You can ask us to pause or stop follow-ups at any time.',
  offer_review:'An owner-approved promotion is available for operator review. Confirm the current server-calculated eligibility and terms before preparing any customer offer. No discount or eligibility is promised in this draft.'
});
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const at = value => { const n=new Date(value).getTime();if(!Number.isFinite(n))throw fault('INVALID_LIFECYCLE_TIME');return n; };
const code = value => typeof value==='string'&&/^[A-Z][A-Z0-9_]{1,80}$/.test(value)?value:'LIFECYCLE_PROCESSING_FAILED';

// No timer, network, model, transport or send method. The owning local process
// explicitly calls discover()/tick(). Inputs and adapters are backend-only.
class LifecycleScheduler {
  constructor(store,config,{website,marketing,readAuthoritativeState,now=()=>new Date(),quietStart=21,quietEnd=9,frequencyMs=86400000}={}) {
    if(!website||!marketing||typeof readAuthoritativeState!=='function')throw fault('LIFECYCLE_BACKEND_ADAPTERS_REQUIRED');
    if(!Number.isInteger(quietStart)||quietStart<0||quietStart>23||!Number.isInteger(quietEnd)||quietEnd<0||quietEnd>23||quietStart===quietEnd||!Number.isSafeInteger(frequencyMs)||frequencyMs<86400000)throw fault('INVALID_LIFECYCLE_POLICY');
    Object.assign(this,{store,config,website,marketing,readAuthoritativeState,now,quietStart,quietEnd,frequencyMs});
  }
  time(){return new Date(at(this.now()));}
  async capture(token,input,options){const result=await this.website.record(token,input,options);await this.discover();return {...result,sendAllowed:false};}
  async discover(limit=100){
    if(!Number.isInteger(limit)||limit<1||limit>200)throw fault('LIFECYCLE_LIMIT_REJECTED');
    const now=this.time();
    return this.store.tx(async db=>{
      const events=(await db.query(`SELECT e.*,s.tracking_consent,s.marketing_consent,s.version AS current_version FROM nbd_ai.website_events e
        JOIN nbd_ai.website_subjects s ON s.id=e.subject_id WHERE e.expires_at>$1 AND e.erased_at IS NULL
        AND s.tracking_consent=true AND s.marketing_consent=true AND e.consent_version=s.version
        AND e.type IN ('cart_updated','product_saved','checkout_started','customer_registered','followup_requested')
        AND NOT EXISTS(SELECT 1 FROM nbd_ai.lifecycle_jobs j WHERE j.event_id=e.id)
        ORDER BY e.occurred_at,e.id LIMIT $2`,[now,limit])).rows;
      let inserted=0;
      for(const e of events){
        if(!e.tracking_consent||!e.marketing_consent||e.consent_version!==e.current_version)continue;
        const kind=FLOW[e.type],due=new Date(at(e.occurred_at)+(DELAYED.has(kind)?45*60000:0));
        inserted+=(await db.query(`INSERT INTO nbd_ai.lifecycle_jobs(id,dedupe_key,subject_id,event_id,consent_version,kind,entity_digest,available_at,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(dedupe_key) DO NOTHING`,
          [crypto.randomUUID(),identity(this.config,'lifecycle_event',e.id),e.subject_id,e.id,e.consent_version,kind,e.entity_digest,due,e.expires_at])).rowCount;
      }
      if(inserted)await this.store.audit(db,'LIFECYCLE_JOBS_SCHEDULED','worker');
      return {inserted,sendAllowed:false};
    });
  }
  async enqueueOfferReview(subjectId,{reference,triggerId}){
    if(!/^[a-f0-9]{64}$/.test(subjectId)||typeof reference!=='string'||!reference||reference.length>128||typeof triggerId!=='string'||!/^[\w-]{8,128}$/.test(triggerId))throw fault('INVALID_OFFER_REVIEW_TRIGGER');
    const now=this.time(),entity=identity(this.config,'website_entity',subjectId,reference),id=crypto.randomUUID();
    return this.store.tx(async db=>{
      const s=(await db.query('SELECT * FROM nbd_ai.website_subjects WHERE id=$1 FOR UPDATE',[subjectId])).rows[0];
      if(!s?.tracking_consent||!s.marketing_consent)throw fault('LIFECYCLE_CONSENT_REQUIRED',403);
      const saved=(await db.query(`INSERT INTO nbd_ai.lifecycle_jobs(id,dedupe_key,subject_id,consent_version,kind,entity_digest,ciphertext,available_at,expires_at)
        VALUES($1,$2,$3,$4,'offer_review',$5,$6,$7,$8) ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
        [id,identity(this.config,'lifecycle_offer',subjectId,triggerId),subjectId,s.version,entity,seal(this.config,{entity:reference},id),now,new Date(at(now)+86400000)])).rows[0];
      const row=saved||(await db.query('SELECT id FROM nbd_ai.lifecycle_jobs WHERE dedupe_key=$1',[identity(this.config,'lifecycle_offer',subjectId,triggerId)])).rows[0];
      await this.store.audit(db,'LIFECYCLE_OFFER_REVIEW_SCHEDULED','worker');
      return {id:row.id,sendAllowed:false};
    });
  }
  quietUntil(now){
    // Fixed business timezone Asia/Kolkata; no OS-local-time or DST dependency.
    const local=new Date(at(now)+330*60000),hour=local.getUTCHours(),start=this.quietStart,end=this.quietEnd;
    const quiet=start>end?hour>=start||hour<end:hour>=start&&hour<end;
    if(!quiet)return null;
    const resume=new Date(local);resume.setUTCHours(end,0,0,0);
    if(at(resume)<=at(local))resume.setUTCDate(resume.getUTCDate()+1);
    return new Date(at(resume)-330*60000);
  }
  async claim(){
    const now=this.time();
    return this.store.tx(async db=>{
      const controls=(await db.query('SELECT * FROM nbd_ai.lifecycle_controls WHERE id=true FOR SHARE')).rows[0];
      if(!controls||controls.killed)return null;
      const j=(await db.query(`SELECT * FROM nbd_ai.lifecycle_jobs WHERE
        (status='scheduled' AND available_at<=$1) OR (status='processing' AND lease_until<=$1)
        ORDER BY available_at,id FOR UPDATE SKIP LOCKED LIMIT 1`,[now])).rows[0];
      if(!j)return null;
      if(j.attempts>=3){await this.transition(db,j,'dead','LIFECYCLE_RETRY_EXHAUSTED');return null;}
      return (await db.query(`UPDATE nbd_ai.lifecycle_jobs SET status='processing',attempts=attempts+1,lease_id=$2,lease_until=$3,updated_at=$4 WHERE id=$1 RETURNING *`,[j.id,crypto.randomUUID(),new Date(at(now)+60000),now])).rows[0];
    });
  }
  async snapshot(job){
    const s=(await this.store.pool.query('SELECT * FROM nbd_ai.website_subjects WHERE id=$1',[job.subject_id])).rows[0];
    const e=job.event_id?(await this.store.pool.query('SELECT * FROM nbd_ai.website_events WHERE id=$1',[job.event_id])).rows[0]:null;
    if(!s)throw fault('LIFECYCLE_SUBJECT_MISSING');
    if(job.event_id&&(!e||e.erased_at))return {s,e,state:null};
    const customerId=unseal(this.config,s.ciphertext,s.id).customerId;
    if(identity(this.config,'website_subject',customerId)!==s.id)throw fault('LIFECYCLE_CUSTOMER_BINDING_REJECTED');
    const entity=unseal(this.config,e?e.ciphertext:job.ciphertext,e?e.id:job.id).entity;
    if(identity(this.config,'website_entity',s.id,entity)!==job.entity_digest)throw fault('LIFECYCLE_ENTITY_BINDING_REJECTED');
    const state=await this.readAuthoritativeState({subjectId:s.id,customerId,entities:[{digest:job.entity_digest,entity,type:e?e.type:'offer_review'}]});
    const now=this.time();
    if(!state||state.subjectId!==s.id||state.customerVerified!==true||!Number.isFinite(Date.parse(state.verifiedAt))||at(state.verifiedAt)>at(now)+1000||at(now)-at(state.verifiedAt)>30000)throw fault('LIFECYCLE_AUTHORITATIVE_STATE_REQUIRED');
    return {s,e,state,current:state.entities?.[job.entity_digest]};
  }
  reason(job,snapshot,now){
    const {s,e,state,current:c}=snapshot;
    if(!s.tracking_consent||!s.marketing_consent||s.version!==job.consent_version)return 'CONSENT_REVOKED_OR_VERSION_CHANGED';
    if(job.kind==='followup'&&!s.followup_consent)return 'FOLLOWUP_PERMISSION_REQUIRED';
    if(at(job.expires_at)<=at(now)||job.event_id&&(!e||e.erased_at||at(e.expires_at)<=at(now)))return 'LIFECYCLE_EVENT_EXPIRED';
    if(!state||!c||c.owned!==true||c.current!==true||c.takeover!==false||typeof c.version!=='string'||!c.version)return 'AUTHORITATIVE_ENTITY_OR_TAKEOVER_REJECTED';
    if(DELAYED.has(job.kind)&&(c.converted!==false||c.emptyCart===true))return 'CUSTOMER_STATE_CONVERTED_OR_EMPTY';
    if(['abandoned_cart','incomplete_checkout'].includes(job.kind)&&c.emptyCart!==false)return 'AUTHORITATIVE_CART_STATE_REQUIRED';
    if(job.kind==='saved_product'&&c.saved!==true)return 'PRODUCT_NO_LONGER_SAVED';
    if(job.kind==='welcome'&&(e?.source!=='backend'||c.registered!==true))return 'BACKEND_REGISTRATION_REQUIRED';
    if(job.kind==='followup'&&c.followupRequested!==true)return 'FOLLOWUP_NO_LONGER_REQUESTED';
    if(job.kind==='offer_review'&&(c.offerActive!==true||c.offerOwnerApproved!==true))return 'ACTIVE_OWNER_APPROVED_OFFER_REQUIRED';
    return null;
  }
  async transition(db,job,status,reason,availableAt){
    const r=await db.query(`UPDATE nbd_ai.lifecycle_jobs SET status=$2,reason=$3,available_at=COALESCE($4,available_at),lease_id=null,lease_until=null,
      attempts=CASE WHEN $3 IN ('LIFECYCLE_QUIET_TIME','LIFECYCLE_FREQUENCY_CAP','LIFECYCLE_KILLED') AND status='processing' THEN GREATEST(attempts-1,0) ELSE attempts END,
      review_ciphertext=null,review_digest=null,updated_at=$5 WHERE id=$1 RETURNING id`,[job.id,status,reason,availableAt||null,this.time()]);
    if(r.rowCount)await this.store.audit(db,reason,'worker');
    return {id:job.id,status,reason,sendAllowed:false};
  }
  async process(job){
    // Backend I/O happens outside DB locks, then all local authority is rechecked.
    const state=await this.snapshot(job),now=this.time();
    return this.store.tx(async db=>{
      const control=(await db.query('SELECT * FROM nbd_ai.lifecycle_controls WHERE id=true FOR SHARE')).rows[0];
      const s=(await db.query('SELECT * FROM nbd_ai.website_subjects WHERE id=$1 FOR UPDATE',[job.subject_id])).rows[0];
      const current=(await db.query('SELECT * FROM nbd_ai.lifecycle_jobs WHERE id=$1 FOR UPDATE',[job.id])).rows[0];
      if(!current||current.status!=='processing'||current.lease_id!==job.lease_id||at(current.lease_until)<=at(now))throw fault('LIFECYCLE_LEASE_LOST',409);
      if(!control||control.killed)return this.transition(db,current,'scheduled','LIFECYCLE_KILLED',new Date(at(now)+60000));
      const e=job.event_id?(await db.query('SELECT * FROM nbd_ai.website_events WHERE id=$1',[job.event_id])).rows[0]:null;
      const why=this.reason(current,{...state,s,e},now);
      if(why)return this.transition(db,current,'suppressed',why);
      if(at(now)-at(state.state.verifiedAt)>30000)throw fault('LIFECYCLE_STATE_BECAME_STALE');
      if(e){
        const newer=(await db.query(`SELECT 1 FROM nbd_ai.website_events WHERE subject_id=$1 AND entity_digest=$2 AND
          ((type=$3 AND (occurred_at>$4 OR (occurred_at=$4 AND id>$5))) OR type='order_completed') LIMIT 1`,[s.id,e.entity_digest,e.type,e.occurred_at,e.id])).rowCount;
        if(newer)return this.transition(db,current,'suppressed','LIFECYCLE_ENTITY_EVENT_SUPERSEDED');
      }
      const quiet=this.quietUntil(now);
      if(quiet)return this.transition(db,current,'scheduled','LIFECYCLE_QUIET_TIME',quiet);
      const frequency=(await db.query('SELECT * FROM nbd_ai.lifecycle_frequency WHERE subject_id=$1',[s.id])).rows[0];
      const last=Math.max(frequency?at(frequency.last_review_at):0,s.last_marketing_at?at(s.last_marketing_at):0);
      if(last&&at(now)-last<this.frequencyMs)return this.transition(db,current,'scheduled','LIFECYCLE_FREQUENCY_CAP',new Date(last+this.frequencyMs));
      const review={kind:current.kind,body:BODIES[current.kind],disclosure:'Review-only lifecycle draft for Nails by Divya.',commercialClaims:[],sendAllowed:false};
      const hash=digest(review);
      await db.query(`UPDATE nbd_ai.lifecycle_jobs SET status='review',reason='LIFECYCLE_REVIEW_REQUIRED',review_ciphertext=$2,review_digest=$3,
        lease_id=null,lease_until=null,updated_at=$4 WHERE id=$1`,[current.id,seal(this.config,review,current.id),hash,now]);
      await db.query(`INSERT INTO nbd_ai.lifecycle_frequency(subject_id,last_review_at) VALUES($1,$2)
        ON CONFLICT(subject_id) DO UPDATE SET last_review_at=EXCLUDED.last_review_at`,[s.id,now]);
      await this.store.audit(db,'LIFECYCLE_REVIEW_PREPARED','worker');
      return {id:current.id,status:'review',digest:hash,sendAllowed:false};
    });
  }
  async fail(job,error){
    return this.store.tx(async db=>{
      const row=(await db.query(`SELECT * FROM nbd_ai.lifecycle_jobs WHERE id=$1 AND status='processing' AND lease_id=$2 AND lease_until>$3 FOR UPDATE`,[job.id,job.lease_id,this.time()])).rows[0];
      if(!row)return {id:job.id,status:'lease_lost',sendAllowed:false};
      return this.transition(db,row,row.attempts>=3?'dead':'scheduled',row.attempts>=3?'LIFECYCLE_RETRY_EXHAUSTED':code(error?.code),new Date(at(this.time())+Math.min(300,2**row.attempts)*1000));
    });
  }
  async tick(limit=10){
    if(!Number.isInteger(limit)||limit<1||limit>100)throw fault('LIFECYCLE_LIMIT_REJECTED');
    const results=[];
    for(let i=0;i<limit;i++){const job=await this.claim();if(!job)break;try{results.push(await this.process(job));}catch(e){results.push(await this.fail(job,e));}}
    return {results,sendAllowed:false};
  }
  async review(jobId){
    const job=(await this.store.pool.query('SELECT * FROM nbd_ai.lifecycle_jobs WHERE id=$1',[jobId])).rows[0];
    if(!job||job.status!=='review')throw fault('LIFECYCLE_REVIEW_NOT_FOUND',404);
    const fresh=await this.snapshot(job),now=this.time();
    return this.store.tx(async db=>{
      const control=(await db.query('SELECT * FROM nbd_ai.lifecycle_controls WHERE id=true FOR SHARE')).rows[0];
      const s=(await db.query('SELECT * FROM nbd_ai.website_subjects WHERE id=$1 FOR UPDATE',[job.subject_id])).rows[0];
      const current=(await db.query('SELECT * FROM nbd_ai.lifecycle_jobs WHERE id=$1 FOR UPDATE',[job.id])).rows[0];
      if(!current||current.status!=='review')throw fault('LIFECYCLE_REVIEW_NOT_FOUND',404);
      const e=job.event_id?(await db.query('SELECT * FROM nbd_ai.website_events WHERE id=$1',[job.event_id])).rows[0]:null;
      const reason=!control||control.killed?'LIFECYCLE_KILLED':this.reason(current,{...fresh,s,e},now);
      if(reason)return this.transition(db,current,'suppressed',reason);
      if(at(now)-at(fresh.state.verifiedAt)>30000)throw fault('LIFECYCLE_STATE_BECAME_STALE');
      const quiet=this.quietUntil(now);
      if(quiet)return {id:current.id,status:'deferred',reason:'LIFECYCLE_QUIET_TIME',availableAt:quiet,sendAllowed:false};
      if(e&&(await db.query(`SELECT 1 FROM nbd_ai.website_events WHERE subject_id=$1 AND entity_digest=$2 AND
        ((type=$3 AND (occurred_at>$4 OR (occurred_at=$4 AND id>$5))) OR type='order_completed') LIMIT 1`,[s.id,e.entity_digest,e.type,e.occurred_at,e.id])).rowCount)
        return this.transition(db,current,'suppressed','LIFECYCLE_ENTITY_EVENT_SUPERSEDED');
      const review=unseal(this.config,current.review_ciphertext,current.id);
      if(digest(review)!==current.review_digest)throw fault('LIFECYCLE_REVIEW_INTEGRITY_FAILED');
      return {id:current.id,status:'review',digest:current.review_digest,review,sendAllowed:false};
    });
  }
  async emailEligibility(jobId,contactId){
    const review=await this.review(jobId);
    if(review.status!=='review')return review;
    return this.store.tx(async db=>{
      const control=(await db.query('SELECT * FROM nbd_ai.lifecycle_controls WHERE id=true FOR SHARE')).rows[0];
      // Eligibility is read-only. Do not lock a job before EmailMarketing's
      // contact lock: that would invert the worker subject/job lock order.
      const job=(await db.query('SELECT * FROM nbd_ai.lifecycle_jobs WHERE id=$1',[jobId])).rows[0];
      const subject=(await db.query('SELECT * FROM nbd_ai.website_subjects WHERE id=$1',[job.subject_id])).rows[0];
      if(!control||control.killed||!subject?.tracking_consent||!subject.marketing_consent||subject.version!==job.consent_version)
        return {eligible:false,reason:'LIFECYCLE_POLICY_CHANGED',sendAllowed:false};
      const eligible=await this.marketing.eligible(db,contactId);
      if(typeof eligible==='string')return {eligible:false,reason:eligible,sendAllowed:false};
      if(job.status!=='review'||eligible.contact.subject_id!==job.subject_id)throw fault('LIFECYCLE_CONTACT_OWNERSHIP_REJECTED',403);
      return {eligible:true,jobId:job.id,sendAllowed:false};
    });
  }
  async list(limit=50){
    if(!Number.isInteger(limit)||limit<1||limit>100)throw fault('LIFECYCLE_LIMIT_REJECTED');
    return (await this.store.pool.query(`SELECT id,kind,status,reason,attempts,available_at,expires_at,review_digest FROM nbd_ai.lifecycle_jobs ORDER BY created_at DESC,id LIMIT $1`,[limit])).rows;
  }
}
module.exports={LifecycleScheduler,FLOW};
