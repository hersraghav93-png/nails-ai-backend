"use strict";
require("./withDisposableCheckoutDb").verifyFixture();
const assert=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path"),express=require("express"),vm=require("node:vm");
const {once}=require("node:events");
const {getPool,query,closePool}=require("../src/db/pool");
const {Store}=require("../integrations/ai-commerce/store.cjs");
const {identity,unseal}=require("../integrations/ai-commerce/security.cjs");
const {Divv2Service}=require("../integrations/ai-commerce/divv2/service.cjs");
const {createDivv2Router}=require("../integrations/ai-commerce/divv2/router.cjs");
const {parseSignedSocial,admitSignedSocial,parseSignedMeta,admitSignedMeta}=require("../integrations/ai-commerce/divv2/adapters.cjs");
const {previewHtml}=require("../integrations/ai-commerce/divv2/preview.cjs");
const key=()=>crypto.randomBytes(32).toString("hex");
const config={identityKey:key(),opsKey:key(),dataKey:crypto.randomBytes(32),testBindings:[{channel:"website",accountId:"preview-store",subjectId:"visitor-a"},{channel:"website",accountId:"preview-store",subjectId:"visitor-b"},
  {channel:"instagram",accountId:"ig-test",subjectId:"visitor-a"},{channel:"messenger",accountId:"page-test",subjectId:"visitor-a"},{channel:"whatsapp",accountId:"1415796158291311",subjectId:"917307622189"}],meta:{whatsapp:{appSecret:key(),businessAccountId:"1662536298655967"},instagram:{appSecret:key()},messenger:{appSecret:key()}}};
const [a,b,ig,ms,wa]=config.testBindings,pool=getPool(),store=new Store(pool,config);let calls=0,mode="ok",checks=0,server;
const draft=text=>({disclosure:"NBD automated assistant",body:"Synthetic safe reply for "+text,digest:crypto.createHash("sha256").update(text).digest("hex"),intent:"sizing",language:"en",claims:[],sendAllowed:false});
const core={reply:async input=>{calls++;assert.ok(config.testBindings.some(r=>r.channel===input.channel&&r.accountId===input.accountId&&r.subjectId===input.subjectId));
  if(mode==="error")throw Error("SENSITIVE_PROVIDER_DETAIL_NEVER_EXPOSE");if(mode==="takeover")await store.control(service.conversation(input),"takeover","Synthetic takeover during grounding");return draft(input.text);}};
const proofs=new Map();
const service=new Divv2Service({store,config,core,linkProofVerifier:async({token})=>proofs.get(token)});
async function reset(){await query("TRUNCATE nbd_ai.conversations,nbd_ai.audit,nbd_ai.quota RESTART IDENTITY CASCADE");calls=0;mode="ok";proofs.clear();}
async function check(name,fn){await reset();await fn();checks++;console.log("PASS "+name);}
async function message(route=a,text="How to size?",requestId=crypto.randomUUID()){return service.message({route,text,requestId,consent:true});}
function socialPayload(route,{id=crypto.randomUUID(),text="Size help",echo=false,to=route.accountId,from=route.subjectId}={}){return {object:route.channel==="instagram"?"instagram":"page",entry:[{id:route.accountId,messaging:[{sender:{id:from},recipient:{id:to},timestamp:Date.now(),message:{mid:id,text,is_echo:echo}}]}]};}
function signed(route,body){const raw=Buffer.from(JSON.stringify(body));return {channel:route.channel,raw,signature:"sha256="+crypto.createHmac("sha256",config.meta[route.channel].appSecret).update(raw).digest("hex")};}
function proof(route,customer="verified-customer",approvalId=crypto.randomUUID()){const token="proof-"+crypto.randomUUID();proofs.set(token,{verified:true,approved:true,routeDigest:service.conversation(route),customerId:customer,approvalId,expiresAt:Date.now()+60000});return token;}
async function main(){const dir=path.resolve(__dirname,"../integrations/ai-commerce");for(const file of ["schema.sql","phase2.sql","divv2/schema.sql"])await query(fs.readFileSync(path.join(dir,file),"utf8"));
  await check("explicit preview consent is required before storing an enquiry",async()=>{await assert.rejects(service.message({route:a,text:"hello",requestId:crypto.randomUUID(),consent:false}),{code:"EXPLICIT_SUPPORT_CONSENT_REQUIRED"});assert.equal((await query("SELECT count(*)::int AS n FROM nbd_ai.inbox")).rows[0].n,0);assert.equal(calls,0);});
  await check("website preview persists encrypted isolated transcripts and does not dispatch",async()=>{const result=await message();assert.equal(result.sendAllowed,false);assert.ok(result.draft.body);assert.equal(result.reviewOnly,true);const t=await service.transcript(a);assert.equal(t.messages.length,1);assert.equal((await service.transcript(b)).messages.length,0);assert.equal((await query("SELECT status FROM nbd_ai.inbox")).rows[0].status,"done");assert.equal((await query("SELECT count(*)::int AS n FROM nbd_ai.outbox")).rows[0].n,0);const row=(await query("SELECT ciphertext FROM nbd_ai.inbox")).rows[0];assert.ok(!row.ciphertext.includes("How to size"));assert.equal(calls,1);});
  await check("request id dedupe is durable while conflicting text is rejected",async()=>{const id=crypto.randomUUID(),first=await message(a,"Measure help",id),again=await message(a,"Measure help",id);assert.equal(first.eventId,again.eventId);assert.equal(calls,1);await assert.rejects(message(a,"different",id),{code:"PREVIEW_IDEMPOTENCY_CONFLICT"});assert.equal((await service.transcript(a)).messages.length,1);});
  await check("atomic preview admission cannot be claimed by the general review worker",async()=>{await message();assert.equal(await store.claim(),null);assert.equal((await query("SELECT count(*)::int AS n FROM nbd_ai.divv2_events")).rows[0].n,1);});
  await check("atomic quota charging rejects either limit without partial admission and bypasses controls",async()=>{
    for(const bucket of ["inbound:global","inbound:"+service.conversation(a)]){
      await reset();
      const limit=bucket==="inbound:global"?100:10;
      await query("INSERT INTO nbd_ai.quota SELECT $1,date_trunc('minute',now())+k*interval '1 minute',$2 FROM generate_series(0,1) k",[bucket,limit]);
      await assert.rejects(message(),{code:"RATE_LIMITED"});
      const r=(await query(`SELECT (SELECT count(*) FROM nbd_ai.quota)::int AS buckets,
        (SELECT sum(used) FROM nbd_ai.quota)::int AS used,(SELECT count(*) FROM nbd_ai.conversations)::int AS conversations,
        (SELECT count(*) FROM nbd_ai.audit)::int AS audits,(SELECT count(*) FROM nbd_ai.inbox)::int AS inbox`)).rows[0];
      assert.deepEqual(r,{buckets:2,used:2*limit,conversations:0,audits:0,inbox:0});
      assert.equal((await message(a,"STOP")).state,"blocked");assert.equal(calls,0);
      assert.equal((await query("SELECT count(*)::int n FROM nbd_ai.consent_events WHERE NOT granted")).rows[0].n,2);
    }
  });
  await check("new leases commit before generation, replay charges once and a lost reply is recovered",async()=>{
    const id=crypto.randomUUID();let generated=0;
    const isolated=new Divv2Service({store,config,core:{reply:async({text})=>{
      const row=(await query(`SELECT v.state,i.status,v.lease_id IS NOT NULL AS leased,c.support_consent
        FROM nbd_ai.divv2_events v JOIN nbd_ai.inbox i ON v.event_id=i.id
        JOIN nbd_ai.conversations c ON c.id=v.conversation_id`)).rows[0];
      assert.deepEqual(row,{state:"rendering",status:"done",leased:true,support_consent:true});generated++;return draft(text);
    }}});
    const args={route:a,text:"Size?",requestId:id,consent:true};
    const first=await isolated.message(args),again=await isolated.message(args);
    assert.equal(generated,1);assert.deepEqual(again,first);assert.ok(first.draft);assert.equal(first.lease,undefined);
    assert.deepEqual((await query("SELECT used FROM nbd_ai.quota")).rows,[{used:1},{used:1}]);
    assert.deepEqual((await query("SELECT code FROM nbd_ai.audit ORDER BY id")).rows.map(r=>r.code),["EVENT_ACCEPTED","DIVV_PREVIEW_CONSENT","DIVV_REVIEW_DRAFT_READY"]);
    assert.equal((await query("SELECT count(*)::int n FROM nbd_ai.consent_events")).rows[0].n,1);
  });
  await check("revocation, version drift, or expired/replaced lease during grounding prevents draft and ready audit",async()=>{
    for(const race of ["withdraw","resume","expire","steal"]){
      await reset();const cid=service.conversation(a);
      const isolated=new Divv2Service({store,config,core:{reply:async({text})=>{
        if(race==="withdraw")await store.control(cid,"support_revoke","Disposable consent withdrawal");
        if(race==="resume"){await store.control(cid,"takeover","Disposable operator takeover");await store.control(cid,"resume","Disposable operator resume");}
        if(race==="expire")await query("UPDATE nbd_ai.divv2_events SET lease_until=now()-interval '1 second'");
        if(race==="steal")await query("UPDATE nbd_ai.divv2_events SET lease_id=$1",[crypto.randomUUID()]);
        return draft(text);
      }}});
      const answer=await isolated.message({route:a,text:"Size?",requestId:crypto.randomUUID(),consent:true});
      assert.equal(answer.sendAllowed,false);assert.ok(answer.error||answer.paused);assert.equal(answer.draft,undefined);
      assert.equal((await query("SELECT 1 FROM nbd_ai.drafts")).rowCount,0);
      assert.equal((await query("SELECT 1 FROM nbd_ai.audit WHERE code='DIVV_REVIEW_DRAFT_READY'")).rowCount,0);
      const v=(await query("SELECT state FROM nbd_ai.divv2_events")).rows[0];
      assert.equal(v.state,({withdraw:"paused",resume:"paused",expire:"error",steal:"rendering"})[race]);
    }
  });
  await check("an admitted pending website event stays unleased until render and retries cannot create consent",async()=>{
    const id=crypto.randomUUID(),mid="preview."+identity(config,"divv2_request",a.channel,a.accountId,a.subjectId,id);
    const evt=require("../integrations/ai-commerce/meta.cjs").event(config,a.channel,a.accountId,a.subjectId,mid,"Size?",Date.now());
    const receipt=await service.admit(evt,"local_preview",false);
    assert.equal(receipt.lease,undefined);
    assert.deepEqual((await query("SELECT state,lease_id FROM nbd_ai.divv2_events")).rows,[{state:"pending",lease_id:null}]);
    assert.equal((await message(a,"Size?",id)).paused,true);assert.equal(calls,0);
    assert.equal((await query("SELECT 1 FROM nbd_ai.consent_events")).rowCount,0);
    await store.control(service.conversation(a),"support_grant","Explicit reconsent in disposable fixture");
    assert.ok((await service.render(evt.id)).draft);assert.equal(calls,1);
  });
  await check("concurrent duplicates render only once",async()=>{
    // Hold the real committed lease across the second request, independent of CPU or disk speed.
    let signal,release;
    const entered=new Promise(resolve=>{signal=resolve;}),gate=new Promise(resolve=>{release=resolve;});
    const isolated=new Divv2Service({store,config,core:{reply:async({text})=>{calls++;signal();await gate;return draft(text);}}});
    const args={route:a,text:"Same",requestId:crypto.randomUUID(),consent:true};
    const first=isolated.message(args);
    try{
      await Promise.race([entered,first.then(()=>assert.fail("generation did not hold the lease"))]);
      await assert.rejects(isolated.message(args),{code:"DIVV_REPLY_IN_PROGRESS"});
    }finally{release();}
    const reply=await first;assert.ok(reply.draft);
    assert.deepEqual(await isolated.message(args),reply);assert.equal(calls,1);
    assert.equal((await query("SELECT 1 FROM nbd_ai.drafts")).rowCount,1);
  });
  await check("channel account and subject HMAC scopes remain separate",async()=>{await message(a,"Private A");await message(b,"Private B");assert.notEqual(service.conversation(a),service.conversation(ig));assert.notEqual(service.conversation(a),service.conversation(b));assert.deepEqual((await service.transcript(a)).messages.map(m=>m.text),["Private A"]);await assert.rejects(message({...a,subjectId:"unknown"}),{code:"DIVV_TEST_ROUTE_REQUIRED"});await assert.rejects(message(ig),{code:"WEBSITE_PREVIEW_ONLY"});});
  await check("handover works before the first enquiry and never grants implicit consent",async()=>{assert.equal((await service.handover(a)).paused,true);const c=(await query("SELECT state,support_consent FROM nbd_ai.conversations WHERE id=$1",[service.conversation(a)])).rows[0];assert.equal(c.state,"human");assert.equal(c.support_consent,false);assert.equal((await message()).paused,true);assert.equal(calls,0);});
  await check("STOP and takeover prevent core replies and cannot auto resume",async()=>{await message();await message(a,"STOP");const before=calls;assert.equal((await message(a,"new question")).paused,true);assert.equal(calls,before);assert.equal((await query("SELECT state FROM nbd_ai.conversations WHERE id=$1",[service.conversation(a)])).rows[0].state,"blocked");});
  await check("takeover during read-only generation suppresses the draft",async()=>{mode="takeover";assert.equal((await message()).paused,true);assert.equal((await query("SELECT count(*)::int AS n FROM nbd_ai.drafts")).rows[0].n,0);});
  await check("failures are durable sanitized and do not automatically rerun",async()=>{mode="error";const id=crypto.randomUUID(),r=await message(a,"help",id);assert.equal(r.error,true);assert.equal(r.code,"DIVV_REPLY_UNAVAILABLE");assert.ok(!JSON.stringify(r).includes("SENSITIVE"));await message(a,"help",id);assert.equal(calls,1);});
  await check("reply timeout and malformed core actions stay review only",async()=>{const timeoutService=new Divv2Service({store,config,core:{reply:async()=>new Promise(()=>{})},replyTimeoutMs:20});const r=await timeoutService.message({route:a,text:"timeout",requestId:crypto.randomUUID(),consent:true});assert.equal(r.code,"DIVV_REPLY_TIMEOUT");const bad=new Divv2Service({store,config,core:{reply:async()=>({...draft("bad"),sendAllowed:true})}});assert.equal((await bad.message({route:b,text:"bad",requestId:crypto.randomUUID(),consent:true})).error,true);assert.equal((await query("SELECT count(*)::int AS n FROM nbd_ai.drafts")).rows[0].n,0);});
  await check("official IG and Messenger envelopes require signature account and approved sender",async()=>{for(const route of [ig,ms]){const body=socialPayload(route),input=signed(route,body);const events=parseSignedSocial(config,input);assert.equal(events.length,1);assert.equal(events[0].route.subjectId,route.subjectId);assert.throws(()=>parseSignedSocial(config,{...input,signature:"sha256="+"0".repeat(64)}),{code:"INVALID_META_SIGNATURE"});assert.throws(()=>parseSignedSocial(config,signed(route,socialPayload(route,{to:"foreign-account"}))),{code:"ACCOUNT_MISMATCH"});assert.equal(parseSignedSocial(config,signed(route,socialPayload(route,{from:"unknown"}))).length,0);assert.throws(()=>parseSignedSocial(config,{...input,raw:Buffer.alloc(65537)}),{code:"SOCIAL_PAYLOAD_LIMIT"});}
    assert.equal((await query("SELECT count(*)::int AS n FROM nbd_ai.inbox")).rows[0].n,0);});
  await check("signed social admission stays consent-gated and echoes hand over",async()=>{const admitted=await admitSignedSocial(service,signed(ig,socialPayload(ig)));const id=admitted.events[0].eventId;assert.equal((await service.render(id)).paused,true);assert.equal(calls,0);await store.control(service.conversation(ig),"support_grant","Synthetic explicit social support consent");assert.ok((await service.render(id)).draft);const duplicate=await admitSignedSocial(service,signed(ms,socialPayload(ms,{id:"echo",echo:true,from:ms.accountId,to:ms.subjectId})));assert.equal((await service.render(duplicate.events[0].eventId)).paused,true);});
  await check("WhatsApp adapter binds WABA phone and recipient; dashboard placeholders create no consent or window",async()=>{
    const body={object:"whatsapp_business_account",entry:[{id:config.meta.whatsapp.businessAccountId,changes:[{field:"messages",value:{metadata:{phone_number_id:wa.accountId},messages:[{id:"wamid.fixture",type:"text",from:wa.subjectId,text:{body:"Sizing help"},timestamp:String(Math.floor(Date.now()/1000))}]}}]}]};
    const placeholder=structuredClone(body);placeholder.entry[0].changes[0].value.messages[0].from="16505551111";
    assert.equal((await admitSignedMeta(service,signed(wa,placeholder))).admitted,0);assert.equal((await query("SELECT count(*)::int AS n FROM nbd_ai.conversations")).rows[0].n,0);
    const wrong=structuredClone(body);wrong.entry[0].id="1111111111111111";assert.throws(()=>parseSignedMeta(config,signed(wa,wrong)),{code:"UNAPPROVED_TEST_BUSINESS"});
    const wrongPhone=structuredClone(body);wrongPhone.entry[0].changes[0].value.metadata.phone_number_id="1111111111111111";assert.throws(()=>parseSignedMeta(config,signed(wa,wrongPhone)),{code:"UNAPPROVED_TEST_ACCOUNT"});
    const accepted=await admitSignedMeta(service,signed(wa,body));assert.equal(accepted.admitted,1);assert.equal((await service.render(accepted.events[0].eventId)).paused,true);assert.equal(calls,0);
    await store.control(service.conversation(wa),"support_grant","Synthetic explicit verified test WhatsApp support consent");assert.ok((await service.render(accepted.events[0].eventId)).draft);assert.equal(calls,1);
  });
  await check("identity linking requires two verified explicit matching-customer approvals",async()=>{await message(a,"A only");await message(b,"B only");await assert.rejects(service.link({routeA:a,routeB:b,proofA:"not-real-proof-token",proofB:"different-proof-token"}),{code:"DUAL_IDENTITY_APPROVAL_REQUIRED"});const proofA=proof(a),proofB=proof(b,"wrong-customer");await assert.rejects(service.link({routeA:a,routeB:b,proofA,proofB}),{code:"DUAL_IDENTITY_APPROVAL_REQUIRED"});const result=await service.link({routeA:a,routeB:b,proofA,proofB:proof(b)});assert.equal(result.linked,true);assert.equal(result.sharedConversation,false);assert.deepEqual((await service.transcript(a)).messages.map(m=>m.text),["A only"]);const row=(await query("SELECT * FROM nbd_ai.divv2_identity_links")).rows[0];assert.ok(!JSON.stringify(row).includes("verified-customer"));assert.equal((await query("SELECT count(*)::int AS n FROM nbd_ai.divv2_link_approvals")).rows[0].n,2);});
  await check("local HTTP guard prevents CSRF Host rebinding XSS and public social routes",async()=>{const app=express();server=app.listen(0,"127.0.0.1");await once(server,"listening");const origin="http://127.0.0.1:"+server.address().port;app.use("/divv2",createDivv2Router({service,origin,opsKey:config.opsKey}));
    const req=(route,body,headers={})=>fetch(origin+"/divv2"+route,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+config.opsKey,"Content-Type":"application/json",...headers},body:body?JSON.stringify(body):undefined});
    let r=await fetch(origin+"/divv2/");assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");assert.ok(r.headers.get("content-security-policy").includes("default-src 'none'"));const html=await r.text();assert.ok(html.includes("body.textContent=text"));assert.ok(!html.includes("localStorage"));new vm.Script(html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1]);
    r=await fetch(origin+"/divv2/config");assert.equal(r.status,401);r=await req("/config",null,{Origin:"https://evil.example"});assert.equal(r.status,403);
    const rebound=await new Promise((resolve,reject)=>{const request=require("node:http").get(origin+"/divv2/config",{headers:{Host:"evil.example",Authorization:"Bearer "+config.opsKey}},response=>{response.resume();response.on("end",()=>resolve(response.statusCode));});request.on("error",reject);});assert.equal(rebound,403);
    r=await req("/message",{route:a,text:"<img src=x onerror=alert(1)>",requestId:crypto.randomUUID(),consent:true});assert.equal(r.status,200);assert.ok((await r.json()).draft.body.includes("<img"));
    r=await req("/message",{route:a,text:"x",requestId:crypto.randomUUID(),consent:true,sql:"DROP"});assert.equal(r.status,400);r=await req("/message",{route:a,text:"x".repeat(20000),requestId:crypto.randomUUID(),consent:true});assert.equal(r.status,413);r=await req("/link",{routeA:a,routeB:b,email:"same@example.invalid"});assert.equal(r.status,400);r=await req("/meta/instagram",{});assert.equal(r.status,404);
    await new Promise(resolve=>server.close(resolve));server=null;
  });
  console.log(`PASS ${checks} Divv2 suites; provider IO=0; model inference=0; production writes=0`);
}
main().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{if(server)await new Promise(resolve=>server.close(resolve));await closePool();});
