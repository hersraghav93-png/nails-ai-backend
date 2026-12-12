"use strict";
const crypto=require("node:crypto");
const {fault}=require("../config.cjs");
const {identity,seal,unseal}=require("../security.cjs");
const {event}=require("../meta.cjs");
const CHANNELS=["website","whatsapp","instagram","messenger"];
const SAFE=/^[\w.-]{1,128}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const KEYS=["channel","accountId","subjectId"];
class Divv2Service {
  constructor({store,config,core,linkProofVerifier,replyTimeoutMs=5000}) {
    if(typeof core?.reply!=="function" || !Number.isSafeInteger(replyTimeoutMs) || replyTimeoutMs<10 || replyTimeoutMs>10000)throw fault("DIVV_CORE_REQUIRED");
    this.store=store;this.config=config;this.core=core;this.linkProofVerifier=linkProofVerifier;this.replyTimeoutMs=replyTimeoutMs;
  }
  route(input) {
    if(!input || typeof input!=="object" || Array.isArray(input) || Object.keys(input).some(k=>!KEYS.includes(k)) ||
      !CHANNELS.includes(input.channel) || ![input.accountId,input.subjectId].every(v=>typeof v==="string"&&SAFE.test(v)) ||
      !this.config.testBindings.some(b=>KEYS.every(k=>b[k]===input[k])))throw fault("DIVV_TEST_ROUTE_REQUIRED",403);
    return Object.fromEntries(KEYS.map(k=>[k,input[k]]));
  }
  conversation(route){return identity(this.config,"conversation",route.channel,route.accountId,route.subjectId);}
  async message({route:input,text,requestId,consent}) {
    const route=this.route(input);
    if(route.channel!=="website")throw fault("WEBSITE_PREVIEW_ONLY",403);
    if(consent!==true)throw fault("EXPLICIT_SUPPORT_CONSENT_REQUIRED",428);
    if(typeof text!=="string" || !text.trim() || text.length>4000 || !UUID.test(requestId))throw fault("INVALID_PREVIEW_MESSAGE");
    const mid="preview."+identity(this.config,"divv2_request",route.channel,route.accountId,route.subjectId,requestId);
    const e=event(this.config,route.channel,route.accountId,route.subjectId,mid,text,Date.now());
    await this.admit(e,"local_preview",true);
    return this.render(e.id);
  }
  async admit(e,admission,initialConsent=false) {
    if(!["local_preview","signed_provider"].includes(admission))throw fault("INVALID_ADMISSION");
    this.route({channel:e.channel,accountId:e.route?.accountId,subjectId:e.route?.subjectId});
    if(e.conversationId!==this.conversation({channel:e.channel,...e.route}))throw fault("CONVERSATION_SCOPE_MISMATCH",403);
    if(admission==="local_preview"&&e.channel!=="website")throw fault("WEBSITE_PREVIEW_ONLY",403);
    if(admission==="signed_provider"&&!["whatsapp","instagram","messenger"].includes(e.channel))throw fault("SOCIAL_CHANNEL_NOT_ALLOWED",403);
    return this.store.tx(async db=>{
      // Reuse Store's canonical admission inside THIS transaction: metadata,
      // terminal inbox ownership and consent commit atomically. A general
      // review worker can never claim an intervening pending preview event.
      const transactionalStore=Object.create(this.store);
      transactionalStore.tx=async fn=>fn(db);
      const result=await transactionalStore.ingest([e]);
      const locked=(await db.query(`SELECT row_to_json(c) AS conversation,row_to_json(i) AS inbox
        FROM nbd_ai.conversations c JOIN nbd_ai.inbox i ON i.conversation_id=c.id
        WHERE c.id=$1 AND i.id=$2 FOR UPDATE OF c,i`,[e.conversationId,e.id])).rows[0];
      const c=locked?.conversation,i=locked?.inbox;
      if(!i || i.conversation_id!==e.conversationId || !i.ciphertext || unseal(this.config,i.ciphertext,e.id).text!==e.text)throw fault("PREVIEW_IDEMPOTENCY_CONFLICT",409);
      const prior=(await db.query("SELECT * FROM nbd_ai.divv2_events WHERE event_id=$1",[e.id])).rows[0];
      if(!prior && ((i.status==="processing"&&new Date(i.lease_until)>new Date()) || (await db.query("SELECT 1 FROM nbd_ai.drafts WHERE event_id=$1",[e.id])).rowCount))throw fault("EVENT_OWNED_BY_OTHER_WORKER",409);
      // Only an initial, explicitly checked LOCAL PREVIEW consent is recorded.
      // Provider delivery or a repeat request never supplies implicit consent.
      if(initialConsent===true && admission==="local_preview" && c.state==="active" && c.version===1 && !c.support_consent &&
        !(await db.query("SELECT 1 FROM nbd_ai.consent_events WHERE conversation_id=$1 LIMIT 1",[c.id])).rowCount){
        await db.query("UPDATE nbd_ai.conversations SET support_consent=true,version=version+1 WHERE id=$1",[c.id]);
        await db.query("INSERT INTO nbd_ai.consent_events(conversation_id,purpose,granted,evidence_digest) VALUES($1,'support',true,$2)",[c.id,identity(this.config,"divv2_preview_consent",e.id)]);
        await this.store.audit(db,"DIVV_PREVIEW_CONSENT","operator",c.id,e.id);
      }
      await db.query("INSERT INTO nbd_ai.divv2_events(event_id,conversation_id,admission) VALUES($1,$2,$3) ON CONFLICT(event_id) DO NOTHING",[e.id,c.id,admission]);
      await db.query("UPDATE nbd_ai.inbox SET status='done',lease_id=null,lease_until=null WHERE id=$1",[e.id]);
      return {eventId:e.id,conversationId:c.id,duplicate:result.duplicates===1,reviewOnly:true};
    });
  }
  async render(eventId) {
    if(typeof eventId!=="string" || !/^[a-f0-9]{64}$/.test(eventId))throw fault("INVALID_EVENT_ID");
    const lease=await this.store.tx(async db=>{
      const r=(await db.query(`SELECT v.*,i.ciphertext,i.expires_at,c.state AS conversation_state,c.support_consent,c.version FROM nbd_ai.divv2_events v
        JOIN nbd_ai.inbox i ON i.id=v.event_id JOIN nbd_ai.conversations c ON c.id=v.conversation_id WHERE v.event_id=$1 FOR UPDATE OF c,v`,[eventId])).rows[0];
      if(!r)throw fault("DIVV_EVENT_NOT_FOUND",404);
      if(r.conversation_state!=="active" || !r.support_consent){await db.query("UPDATE nbd_ai.divv2_events SET state='paused' WHERE event_id=$1",[eventId]);return {paused:true,eventId,conversationId:r.conversation_id,state:r.conversation_state,reason:r.support_consent?"HUMAN_HANDOVER":"SUPPORT_CONSENT_REQUIRED"};}
      if(!r.ciphertext || new Date(r.expires_at)<=new Date())throw fault("DIVV_EVENT_EXPIRED",410);
      if(r.state==="ready")return {ready:true};
      if(r.state==="rendering"&&new Date(r.lease_until)>new Date())throw fault("DIVV_REPLY_IN_PROGRESS",409);
      if(r.state==="error")return {error:true,eventId,conversationId:r.conversation_id,code:r.error_code};
      // Trusted route recovered from the fixed allowlist/HMAC, never user text.
      const route=this.config.testBindings.find(b=>CHANNELS.includes(b.channel)&&this.conversation(b)===r.conversation_id);
      if(!route)throw fault("DIVV_TEST_ROUTE_REQUIRED",403);
      const leaseId=crypto.randomUUID();await db.query("UPDATE nbd_ai.divv2_events SET state='rendering',lease_id=$2,lease_until=now()+interval '15 seconds' WHERE event_id=$1",[eventId,leaseId]);
      return {eventId,conversationId:r.conversation_id,version:r.version,leaseId,text:unseal(this.config,r.ciphertext,eventId).text,route};
    });
    if(lease.paused)return {...lease,sendAllowed:false};
    if(lease.error)return {...lease,sendAllowed:false,retryAutomatically:false};
    if(lease.ready)return this.response(eventId);
    let timeout;
    try{
      const draft=await Promise.race([this.core.reply({...lease.route,text:lease.text}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(fault("DIVV_REPLY_TIMEOUT",503)),this.replyTimeoutMs);})]);
      if(!draft || typeof draft.disclosure!=="string" || draft.disclosure.length>300 || typeof draft.body!=="string" || !draft.body.length || draft.body.length>10000 || draft.sendAllowed!==false || !/^[a-f0-9]{64}$/.test(draft.digest) ||
        typeof draft.intent!=="string" || !["en","hi","hinglish"].includes(draft.language) || !Array.isArray(draft.claims) || draft.claims.length>30 || JSON.stringify(draft).length>20000)throw fault("DIVV_INVALID_CORE_RESPONSE",503);
      await this.store.tx(async db=>{
        const locked=(await db.query(`SELECT row_to_json(c) AS conversation,row_to_json(v) AS event
          FROM nbd_ai.conversations c JOIN nbd_ai.divv2_events v ON v.conversation_id=c.id
          WHERE c.id=$1 AND v.event_id=$2 FOR UPDATE OF c,v`,[lease.conversationId,eventId])).rows[0];
        if(!locked)throw fault("DIVV_REPLY_LEASE_LOST",409);
        const c=locked.conversation,r=locked.event;
        if(r.lease_id!==lease.leaseId || new Date(r.lease_until)<=new Date())throw fault("DIVV_REPLY_LEASE_LOST",409);
        if(c.state!=="active" || !c.support_consent || c.version!==lease.version){await db.query("UPDATE nbd_ai.divv2_events SET state='paused',lease_id=null,lease_until=null WHERE event_id=$1",[eventId]);return;}
        if(draft.requiresHuman===true){await db.query("UPDATE nbd_ai.conversations SET state='human',version=version+1 WHERE id=$1",[c.id]);await db.query("UPDATE nbd_ai.divv2_events SET state='paused',lease_id=null,lease_until=null WHERE event_id=$1",[eventId]);await this.store.audit(db,"DIVV_HUMAN_HANDOVER","worker",c.id,eventId);return;}
        await db.query("INSERT INTO nbd_ai.drafts(event_id,conversation_id,ciphertext) VALUES($1,$2,$3) ON CONFLICT(event_id) DO NOTHING",[eventId,c.id,seal(this.config,draft,eventId)]);
        await db.query("UPDATE nbd_ai.divv2_events SET state='ready',lease_id=null,lease_until=null WHERE event_id=$1",[eventId]);
        await this.store.audit(db,"DIVV_REVIEW_DRAFT_READY","worker",c.id,eventId);
      });
      return this.response(eventId);
    }catch(err){
      const code=err.code==="DIVV_REPLY_TIMEOUT"?"DIVV_REPLY_TIMEOUT":"DIVV_REPLY_UNAVAILABLE";
      await this.store.tx(async db=>{await db.query("UPDATE nbd_ai.divv2_events SET state='error',error_code=$3,lease_id=null,lease_until=null WHERE event_id=$1 AND lease_id=$2",[eventId,lease.leaseId,code]);await this.store.audit(db,"DIVV_REPLY_FAILED","worker",lease.conversationId,eventId);});
      return {eventId,conversationId:lease.conversationId,error:true,code,sendAllowed:false,retryAutomatically:false};
    }finally{clearTimeout(timeout);}
  }
  async response(eventId){
    const r=(await this.store.pool.query(`SELECT v.state,v.error_code,v.conversation_id,c.state AS conversation_state,c.support_consent,d.ciphertext FROM nbd_ai.divv2_events v
      JOIN nbd_ai.conversations c ON c.id=v.conversation_id LEFT JOIN nbd_ai.drafts d ON d.event_id=v.event_id WHERE v.event_id=$1`,[eventId])).rows[0];
    if(!r)throw fault("DIVV_EVENT_NOT_FOUND",404);
    if(r.state!=="ready" || r.conversation_state!=="active" || !r.support_consent)return {eventId,conversationId:r.conversation_id,paused:true,state:r.conversation_state,sendAllowed:false};
    return {eventId,conversationId:r.conversation_id,draft:unseal(this.config,r.ciphertext,eventId),reviewOnly:true,sendAllowed:false};
  }
  async transcript(input){
    const route=this.route(input),id=this.conversation(route);
    const rows=(await this.store.pool.query(`SELECT i.id,i.ciphertext AS enquiry,d.ciphertext AS draft,v.state,v.error_code,i.provider_at FROM nbd_ai.divv2_events v
      JOIN nbd_ai.inbox i ON i.id=v.event_id LEFT JOIN nbd_ai.drafts d ON d.event_id=v.event_id WHERE v.conversation_id=$1 AND i.expires_at>now() ORDER BY i.sequence DESC LIMIT 50`,[id])).rows;
    return {conversationId:id,messages:rows.reverse().map(r=>({eventId:r.id,text:r.enquiry?unseal(this.config,r.enquiry,r.id).text:null,draft:r.draft?unseal(this.config,r.draft,r.id):null,state:r.state,error:r.error_code,at:r.provider_at})),linkedHistoryIncluded:false,sendAllowed:false};
  }
  async handover(input){
    const route=this.route(input),cid=this.conversation(route);
    if(route.channel==="website" && !(await this.store.pool.query("SELECT 1 FROM nbd_ai.conversations WHERE id=$1",[cid])).rowCount){
      const e=event(this.config,route.channel,route.accountId,route.subjectId,"preview.human."+crypto.randomUUID(),"human",Date.now());
      await this.admit(e,"local_preview",false);
    }else await this.store.control(cid,"takeover","Explicit local Divv preview human handover request");
    return {paused:true,sendAllowed:false};
  }
  async link({routeA:rawA,routeB:rawB,proofA,proofB}){
    const a=this.route(rawA),b=this.route(rawB),left=this.conversation(a),right=this.conversation(b);
    if(left===right || typeof this.linkProofVerifier!=="function" || ![proofA,proofB].every(p=>typeof p==="string"&&p.length>=16&&p.length<=2048) || proofA===proofB)throw fault("DUAL_IDENTITY_APPROVAL_REQUIRED",403);
    const pa=await this.linkProofVerifier({token:proofA,expectedRoute:a}),pb=await this.linkProofVerifier({token:proofB,expectedRoute:b});
    for(const [p,routeDigest]of [[pa,left],[pb,right]])if(p?.verified!==true || p.approved!==true || p.routeDigest!==routeDigest || typeof p.customerId!=="string" || !SAFE.test(p.customerId) ||
      typeof p.approvalId!=="string" || p.approvalId.length<16 || p.approvalId.length>128 || !Number.isSafeInteger(p.expiresAt) || p.expiresAt<=Date.now() || p.expiresAt>Date.now()+600000)throw fault("DUAL_IDENTITY_APPROVAL_REQUIRED",403);
    if(pa.customerId!==pb.customerId || pa.approvalId===pb.approvalId)throw fault("DUAL_IDENTITY_APPROVAL_REQUIRED",403);
    return this.store.tx(async db=>{
      const ids=[left,right].sort();await db.query("SELECT pg_advisory_xact_lock(742910485)");
      if((await db.query("SELECT id FROM nbd_ai.conversations WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE",[ids])).rowCount!==2)throw fault("VERIFIED_CONVERSATIONS_REQUIRED",409);
      if([pa,pb].some(p=>p.expiresAt<=Date.now()))throw fault("DUAL_IDENTITY_APPROVAL_REQUIRED",403);
      const customer=identity(this.config,"divv2_verified_customer",pa.customerId),id=identity(this.config,"divv2_link",...ids);
      if((await db.query("SELECT 1 FROM nbd_ai.divv2_identity_links WHERE (left_conversation=ANY($1::text[]) OR right_conversation=ANY($1::text[])) AND customer_digest<>$2",[ids,customer])).rowCount)throw fault("IDENTITY_LINK_CONFLICT",409);
      const existing=(await db.query("SELECT 1 FROM nbd_ai.divv2_identity_links WHERE id=$1",[id])).rowCount;
      if(existing)return {linked:true,duplicate:true,sharedConversation:false,linkedHistoryIncluded:false};
      await db.query("INSERT INTO nbd_ai.divv2_identity_links(id,left_conversation,right_conversation,customer_digest) VALUES($1,$2,$3,$4)",[id,...ids,customer]);
      for(const p of [pa,pb])await db.query("INSERT INTO nbd_ai.divv2_link_approvals(proof_digest,link_id) VALUES($1,$2)",[identity(this.config,"divv2_link_approval",p.approvalId),id]);
      await this.store.audit(db,"DIVV_DUAL_IDENTITY_LINK","operator");
      return {linked:true,sharedConversation:false,linkedHistoryIncluded:false};
    });
  }
}
module.exports={Divv2Service};
