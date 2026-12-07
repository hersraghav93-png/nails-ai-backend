"use strict";
// Trusted local acceptance helper. No public route, provider call or send path.
const {Store}=require('../store.cjs'),{identity,unseal}=require('../security.cjs');
const {fault}=require('../config.cjs'),{OperatorService}=require('../operator-phase3/service.cjs');
async function acceptInbound({pool,config}){
 const controls=(await pool.query('SELECT inference_killed,outbound_killed,marketing_killed FROM nbd_ai.controls WHERE id=true')).rows[0];
 if(!controls?.inference_killed||!controls.outbound_killed||!controls.marketing_killed)throw fault('ACCEPTANCE_KILL_SWITCHES_REQUIRED',403);
 const row=(await pool.query(`SELECT i.* FROM nbd_ai.inbox i WHERE i.kind='text' AND i.expires_at>now()
  AND EXISTS(SELECT 1 FROM nbd_ai.phase3_admissions a WHERE a.event_id=i.id AND NOT a.synthetic AND a.kind='text')
  ORDER BY i.sequence DESC LIMIT 1`)).rows[0];
 if(!row)throw fault('REAL_INBOUND_NOT_YET_OBSERVED',409);
 const route=(await pool.query('SELECT ciphertext FROM nbd_ai.routes WHERE conversation_id=$1',[row.conversation_id])).rows[0];
 if(!route)throw fault('VERIFIED_ROUTE_REQUIRED',409);
 const target=unseal(config,route.ciphertext,row.conversation_id);
 if(target.channel!=='whatsapp'||!config.testBindings.some(b=>b.channel===target.channel&&b.accountId===target.accountId&&b.subjectId===target.subjectId)||
  identity(config,'conversation',target.channel,target.accountId,target.subjectId)!==row.conversation_id)throw fault('ACCEPTANCE_TEST_BINDING_REJECTED',403);
 const store=new Store(pool,config),operator=new OperatorService(store,config);
 const existing=(await pool.query('SELECT 1 FROM nbd_ai.operator_reviews WHERE event_id=$1',[row.id])).rowCount;
 const review=existing?await operator.review(row.id):await operator.buildDraft(row.id);
 const {fallback}=require('../operator-phase3/fallback.cjs');
 if(!review.draft?.body||review.draft.digest!==review.digest||fallback('',{intent:review.draft.intent,language:review.draft.language}).digest!==review.digest)throw fault('CURRENT_DETERMINISTIC_REVIEW_DRAFT_REQUIRED',409);
 const before=(await pool.query('SELECT count(*)::int n FROM nbd_ai.inbox')).rows[0].n;
 const version=(await pool.query('SELECT version FROM nbd_ai.conversations WHERE id=$1',[row.conversation_id])).rows[0].version;
 // Replay the SAME admitted internal event ID. This tests persistence/dedupe;
 // it is not another Meta-origin webhook, and does not write an admission row.
 const replay=await store.ingest([{id:row.id,conversationId:row.conversation_id,channel:target.channel,kind:row.kind,
  text:unseal(config,row.ciphertext,row.id).text,providerAt:new Date(row.provider_at).toISOString(),customerInitiated:true,route:target}]);
 const after=(await pool.query('SELECT count(*)::int n FROM nbd_ai.inbox')).rows[0].n;
 const current=(await pool.query('SELECT state,support_consent,version FROM nbd_ai.conversations WHERE id=$1',[row.conversation_id])).rows[0];
 if(replay.accepted!==0||replay.duplicates!==1||before!==after||version!==current.version)throw fault('ACCEPTANCE_DEDUPE_FAILED',409);
 return {at:new Date().toISOString(),evidence:'non-synthetic admitted candidate plus internal duplicate replay; physical origin needs separate confirmation',eventId:row.id,
  testBindingVerified:true,durableInboxVerified:true,duplicateReplay:{accepted:0,duplicates:1,newInboxRows:0,source:'trusted-local-replay'},
  draft:{intent:review.draft?.intent,language:review.draft?.language,body:review.draft?.body,digest:review.digest},
  conversation:{state:current.state,supportConsent:current.support_consent},controls,sendAllowed:false,
  physicalCustomerOriginVerified:false,requiresOwnerOriginConfirmation:true,providerRetryObserved:false,inferenceInvoked:false,providerSendInvoked:false};
}
async function main(){const {Pool}=require('pg'),local=require('./local.cjs');const pool=new Pool({connectionString:local.databaseUrl(),max:2,connectionTimeoutMillis:3000});try{
 console.log(JSON.stringify(await acceptInbound({pool,config:local.config()}),null,2));
}finally{await pool.end();}}
if(require.main===module)main().catch(e=>{console.error(/^[A-Z_]+$/.test(e.code||'')?e.code:'LOCAL_INBOUND_ACCEPTANCE_UNAVAILABLE');process.exitCode=1;});
module.exports={acceptInbound};
