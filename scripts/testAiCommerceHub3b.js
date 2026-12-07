"use strict";
require('./withDisposableCheckoutDb').verifyFixture();const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),express=require('express');const {once}=require('node:events');const {getPool,query,closePool}=require('../src/db/pool');
const {Store}=require('../integrations/ai-commerce/store.cjs'),{Outbound}=require('../integrations/ai-commerce/outbound.cjs'),{OperatorService}=require('../integrations/ai-commerce/operator-phase3/service.cjs'),{Intelligence,PublicFacts}=require('../integrations/ai-commerce/phase3b/intelligence.cjs'),{createHub}=require('../integrations/ai-commerce/phase3b/hub.cjs');
let server;const key=()=>crypto.randomBytes(32).toString('hex');
async function main(){for(const file of ['schema.sql','phase2.sql','operator-phase3/schema.sql','divv2/schema.sql','phase3b/lifecycle/schema.sql'])await query(fs.readFileSync(path.join(__dirname,'../integrations/ai-commerce',file),'utf8'));
 const config={mode:'dry-run',identityKey:key(),opsKey:key(),toolKey:key(),dataKey:crypto.randomBytes(32),backendOrigin:'http://127.0.0.1:18888',testBindings:[{channel:'website',accountId:'nbd-divv2-local',subjectId:'owner-preview'}],meta:{}};
 const store=new Store(getPool(),config),outbound=new Outbound(store,config),operator=new OperatorService(store,config,{outbound});
 const core=new Intelligence(config,{facts:new PublicFacts(config,{fetcher:async()=>new Response(JSON.stringify({currency:'INR',revision:'a'.repeat(64),verifiedAt:new Date().toISOString(),products:[]}))})});
 const app=express();server=app.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;app.use('/hub',createHub({store,config,core,operator,origin}));
 async function req(route,{body,auth=true,extra={}}={}){return fetch(origin+'/hub'+route,{method:body?'POST':'GET',headers:{...(auth?{Authorization:'Bearer '+config.opsKey}:{}),'Content-Type':'application/json',...extra},body:body?JSON.stringify(body):undefined});}
 const page=await req('/',{auth:false});assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy'),/default-src 'none'/);assert.ok(!(await page.text()).includes(config.opsKey));
 assert.equal((await req('/snapshot',{auth:false})).status,401);assert.equal((await req('/snapshot',{extra:{Origin:'https://evil.invalid'}})).status,403);
 const state=await(await req('/snapshot')).json();assert.equal(state.controls.outbound_killed,true);assert.equal(state.sendAllowed,false);assert.deepEqual(state.lifecycle,[]);
 const price=await(await req('/facts')).json();assert.equal(price.finalPayable,null);assert.equal(price.newPromotions,'inactive_until_owner_approved');
 const sizing=await(await req('/preview',{body:{text:'size kaise measure karun?'}})).json();assert.equal(sizing.language,'hinglish');assert.equal(sizing.sendAllowed,false);assert.ok(sizing.body.includes('mm'));
 assert.equal((await req('/preview',{body:{text:'Hi',price:1}})).status,400);assert.equal((await req('/lifecycle/tick',{body:{}})).status,503);
 const e=require('../integrations/ai-commerce/meta.cjs').event(config,'website','nbd-divv2-local','owner-preview','hub-review-fixture','Synthetic enquiry',Date.now());await store.ingest([e]);
 const reviewed=await(await req('/event/'+e.id)).json();assert.equal(reviewed.controller,'operator');assert.equal(reviewed.enquiry,'Synthetic enquiry');
 assert.equal((await req('/control',{body:{conversationId:e.conversationId,action:'takeover',evidence:'Synthetic operator takeover evidence'}})).status,200);
 assert.equal((await query('SELECT state FROM nbd_ai.conversations')).rows[0].state,'human');
 assert.equal((await req('/control',{body:{conversationId:e.conversationId,action:'sql',evidence:'Synthetic forbidden command'}})).status,403);
 await query('UPDATE nbd_ai.controls SET outbound_killed=false');assert.equal((await req('/kill',{body:{reason:'Synthetic local operator kill test'}})).status,200);assert.equal((await query('SELECT outbound_killed FROM nbd_ai.controls')).rows[0].outbound_killed,true);
 assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.outbox')).rows[0].n,0);console.log('PASS local operator hub CSP/auth/origin, queue/facts/preview, missing-adapter refusal, kill switch; no provider IO');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(server)await new Promise(r=>server.close(r));await closePool();});
