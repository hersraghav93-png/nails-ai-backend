"use strict";
// Trusted, explicitly invoked local owner utility. No HTTP route imports this.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process'),{Pool}=require('pg');
const {root,config,databaseUrl,readSecret}=require('./local.cjs'),{unseal}=require('../security.cjs'),{fault}=require('../config.cjs');
const {fallback,textOf}=require('../operator-phase3/fallback.cjs');
const {hash,approvalClaims,signApproval,verifyApproval,WhatsAppTestTransport}=require('../operator-phase3/transport.cjs');
const policyEvidence='https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/';
function dpapi(action,value){const code=action==='protect'?"[Console]::Write((ConvertTo-SecureString ([Console]::In.ReadToEnd()) -AsPlainText -Force | ConvertFrom-SecureString))":"$v=ConvertTo-SecureString ([Console]::In.ReadToEnd());$p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($v);try{[Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p))}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p)}";const r=spawnSync('pwsh',['-NoProfile','-Command',code],{input:value,encoding:'utf8',windowsHide:true,timeout:10000});if(r.status!==0||!r.stdout)throw fault('OWNER_PROTECTED_KEY_UNAVAILABLE',403);return r.stdout.trim();}
async function main(){
 const [action,id]=process.argv.slice(2);if(!['prepare','send-once','kill'].includes(action)||(action!=='kill'&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id||'')))throw fault('USE_REPLY_PREPARE_OR_SEND_ONCE_WITH_OUTBOX_ID');
 const cfg=action==='kill'?null:config(),pool=new Pool({connectionString:databaseUrl(),max:2,connectionTimeoutMillis:3000});let killMustRestore=false;
 try{
  if(action==='kill'){await pool.query('UPDATE nbd_ai.controls SET outbound_killed=true,inference_killed=true,marketing_killed=true,version=version+1 WHERE id=true');console.log('ALL_LOCAL_TEST_KILL_SWITCHES_ENGAGED');return;}
  const store=new(require('../store.cjs').Store)(pool,cfg),outbound=new(require('../outbound.cjs').Outbound)(store,cfg);
  const row=(await pool.query('SELECT * FROM nbd_ai.outbox WHERE id=$1',[id])).rows[0];
  if(!row||row.status!=='review'||!row.approved||row.attempts!==0)throw fault('APPROVED_UNSENT_REVIEW_REQUIRED',409);
  const payload=unseal(cfg,row.ciphertext,id);if(payload.kind!=='operator_phase3_deterministic')throw fault('OPERATOR_REVIEW_PAYLOAD_REQUIRED',403);
  const draft=fallback('',{intent:payload.intent,language:payload.language}),text=textOf(draft);
  if(draft.requiresHuman||draft.digest!==payload.digest||hash(text)!==payload.textHash)throw fault('FACTS_CHANGED_REVIEW_REQUIRED',409);
  const privateKeyFile=path.join(root,'owner-signing-key.dpapi'),publicKeyFile=path.join(root,'owner-signing-public.pem'),approvalFile=path.join(root,'reply-'+id+'.dpapi');
  if(action==='prepare'){
   const reviewFile=path.join(root,'review-'+id+'.json'),decisionFile=path.join(root,'decision-'+id+'.json');
   fs.writeFileSync(reviewFile,JSON.stringify({outboxId:id,text,textHash:hash(text)}));if(fs.existsSync(decisionFile))fs.unlinkSync(decisionFile);
   const started=Date.now();const ui=spawnSync('pwsh',['-NoProfile','-STA','-File',path.join(__dirname,'owner-review.ps1'),'-ReviewFile',reviewFile,'-DecisionFile',decisionFile],{stdio:'ignore',windowsHide:true});
   if(ui.status!==0||!fs.existsSync(decisionFile))throw fault('OWNER_APPROVAL_CANCELLED',403);
   const decision=JSON.parse(fs.readFileSync(decisionFile,'utf8').replace(/^\uFEFF/,''));fs.unlinkSync(decisionFile);fs.unlinkSync(reviewFile);
   if(decision.approved!==true||Date.parse(decision.approvedAt)<started||Date.parse(decision.approvedAt)>Date.now())throw fault('OWNER_APPROVAL_CANCELLED',403);
   if(!fs.existsSync(privateKeyFile)){
    const keys=crypto.generateKeyPairSync('ed25519',{privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
    fs.writeFileSync(privateKeyFile,dpapi('protect',keys.privateKey));fs.writeFileSync(publicKeyFile,keys.publicKey);
   }
   const privateKey=dpapi('unprotect',fs.readFileSync(privateKeyFile,'utf8'));
   const claims=approvalClaims({outboxId:id,text,nonce:crypto.randomBytes(32).toString('hex'),policyVerifiedAt:Date.now(),policyEvidence});
   fs.writeFileSync(approvalFile,dpapi('protect',signApproval(claims,privateKey)));
   console.log('OWNER_EXACT_REPLY_APPROVAL_SAVED_PRIVATELY; expires in two minutes; no message sent');return;
  }
  // This explicitly named command is the separately controlled activation. It
  // cannot run successfully without the exact fresh owner GUI approval above.
  const publicKey=fs.readFileSync(publicKeyFile,'utf8'),proof=dpapi('unprotect',fs.readFileSync(approvalFile,'utf8'));
  verifyApproval(proof,{publicKey,outboxId:id,text});
  const {inspect}=require('./token-check.cjs');
  const credential=await inspect({accessToken:readSecret('accessToken'),appSecret:readSecret('appSecret'),provenance:JSON.parse(fs.readFileSync(path.join(root,'token-provenance.json'),'utf8').replace(/^\uFEFF/,''))});
  const transport=new WhatsAppTestTransport({activationProvider:async()=> 'OWNER_APPROVED_SINGLE_TEST_REPLY',approvalPublicKey:publicKey,tokenProvider:async()=>credential});
  const operator=new(require('../operator-phase3/service.cjs').OperatorService)(store,cfg,{outbound,transport,approvalPublicKey:publicKey});
  verifyApproval(proof,{publicKey,outboxId:id,text});
  await store.tx(async db=>{const c=(await db.query('SELECT * FROM nbd_ai.controls WHERE id=true FOR UPDATE')).rows[0];if(!c.inference_killed||!c.marketing_killed||!c.outbound_killed)throw fault('TEST_CONTROLS_REQUIRED',403);await db.query('UPDATE nbd_ai.controls SET outbound_killed=false,version=version+1 WHERE id=true');await store.audit(db,'OWNER_SINGLE_REPLY_ACTIVATED','operator',row.conversation_id);});
  killMustRestore=true;
  const result=await operator.dispatch(id,proof);console.log(JSON.stringify({...result,scope:'one-approved-test-reply',inference:'disabled'}));
 }finally{try{if(killMustRestore)await pool.query('UPDATE nbd_ai.controls SET outbound_killed=true,version=version+1 WHERE id=true');}catch{throw fault('LOCAL_OUTBOUND_KILL_RESTORE_REQUIRED',503);}finally{await pool.end();}}
}
if(require.main===module)main().catch(e=>{console.error(/^[A-Z_]+$/.test(e.code||'')?e.code:'PRIVATE_SINGLE_REPLY_REJECTED');process.exitCode=1;});
module.exports={dpapi};
