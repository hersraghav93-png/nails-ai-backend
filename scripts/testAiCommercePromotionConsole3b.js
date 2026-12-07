"use strict";
require("./withDisposableCheckoutDb").verifyFixture();
const assert=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path");
const express=require("express");
const {getPool,query,closePool}=require("../src/db/pool");
const {PromotionConsole}=require("../integrations/ai-commerce/phase3b/promotion-console/index.cjs");
const {createRouter}=require("../integrations/ai-commerce/phase3b/promotion-console/router.cjs");
const {createCommercialAdapters}=require("../integrations/ai-commerce/phase3b/promotion-console/shared-facts.cjs");
const {serveFixture}=require("../integrations/ai-commerce/phase3b/promotion-console/fixture-server.cjs");
const pool=getPool(),key=crypto.randomBytes(32).toString("hex");
let now=Date.now(),checks=0,server,origin,admin,artist,customer,service,proof,customerProof;
const def=o=>({name:"Synthetic 10 percent proposal",kind:"percentage",basisPoints:1000,coupon:"SYNTHETIC10",customerEligibility:"any",qualifyingOrders:"non_cancelled",allowGuest:false,
  startsAt:new Date(Date.now()-3600000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),maxTotalUses:100,maxUsesPerCustomer:1,productScope:"all_public",eligibleSkus:[],eligibleCategories:[],excludedSkus:[],
  existingOfferPolicy:"stack_on_effective",stacking:"exclusive",stackOrder:1,allowedWith:[],excludedWith:[],exclusiveGroup:null,shippingTreatment:"exclude",rounding:"floor_discount_per_unit",...o});
const input=definition=>({definition:definition||def(),idempotencyKey:crypto.randomUUID()});
const reject=(fn,code)=>assert.rejects(fn,e=>e.code===code,code);
async function check(name,fn){await query("TRUNCATE nbd_promotion_console.audit,nbd_promotion_console.receipts,nbd_promotions.rules CASCADE");await fn();checks++;console.log("PASS "+name);}
async function user(role){const id=(await query("INSERT INTO users(email,email_verified_at)VALUES($1,now())RETURNING id",[crypto.randomUUID()+"@example.invalid"])).rows[0].id;if(role)await query("INSERT INTO user_roles(user_id,role_id)VALUES($1,$2)",[id,role]);return id;}
async function http(route,{method="GET",body,token="owner-session",expected=200}={}){const r=await fetch(origin+route,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});const text=await r.text();assert.equal(r.status,expected,route+": "+text);assert.match(r.headers.get("cache-control"),/no-store/);return JSON.parse(text);}
async function run(){
  if(process.argv.includes("--serve-fixture")){
    const fixture=await serveFixture({pool,identityKey:key,ttlMs:90000});
    console.log("DISPOSABLE_PROMOTION_CONSOLE_UI "+fixture.origin+" (synthetic data only; expires "+new Date(fixture.expiresAt).toISOString()+")");
    await fixture.done;return;
  }
  await query(fs.readFileSync(path.resolve(__dirname,"../integrations/ai-commerce/promotions.sql"),"utf8"));
  await query(fs.readFileSync(path.resolve(__dirname,"../integrations/ai-commerce/phase3b/promotion-console/schema.sql"),"utf8"));
  const prices=JSON.stringify((await query("SELECT sku,base_price FROM products ORDER BY sku")).rows);
  admin=await user("super_operator");artist=await user("artist_divya");customer=await user();
  service=new PromotionConsole({pool,identityKey:key,clock:()=>now});proof=service.issueProof({userId:admin,sessionId:crypto.randomUUID()});
  const app=express();app.use("/offers",createRouter({console:service,resolveProof:req=>req.headers.authorization==="Bearer owner-session"?proof:null}));
  server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));origin="http://127.0.0.1:"+server.address().port;
  await check("server proof cannot be cloned, forged, expired or used without current permission",async()=>{
    await reject(()=>service.list({kind:"nbd-promotion-console-proof"}),"AUTHENTICATED_ADMIN_REQUIRED");
    await reject(()=>service.list(service.issueProof({userId:customer,sessionId:crypto.randomUUID()})),"PROMOTION_MANAGEMENT_FORBIDDEN");
    const p=service.issueProof({userId:admin,sessionId:crypto.randomUUID()});now+=300001;await reject(()=>service.list(p),"AUTHENTICATED_ADMIN_REQUIRED");now-=300001;
    const a=service.issueProof({userId:artist,sessionId:crypto.randomUUID()});assert.equal((await service.list(a)).items.length,0);
    await query("DELETE FROM user_roles WHERE user_id=$1",[artist]);await reject(()=>service.create(a,input()),"PROMOTION_MANAGEMENT_FORBIDDEN");
    await query("INSERT INTO user_roles(user_id,role_id)VALUES($1,'artist_divya')",[artist]);service.revokeProof(a);await reject(()=>service.list(a),"AUTHENTICATED_ADMIN_REQUIRED");
  });
  await check("create and edit remain inactive with complete validated explicit policies",async()=>{
    const c=await service.create(proof,input());assert.equal(c.proposal.active,false);assert.equal(c.proposal.revision,1);assert.equal(c.proposal.canActivate,false);
    const d=await service.update(proof,{id:c.proposal.id,expectedRevision:1,definition:def({basisPoints:1500}),idempotencyKey:crypto.randomUUID()});assert.equal(d.proposal.revision,2);assert.equal(d.proposal.definition.basisPoints,1500);assert.equal(d.proposal.active,false);
    const row=(await query("SELECT * FROM nbd_promotions.rules WHERE id=$1",[c.proposal.id])).rows[0];assert.equal(row.active,false);assert.equal(row.approval_digest,null);assert.equal(row.coupon,null);assert.equal(row.uses,0);
    assert.equal((await service.get(proof,row.id)).definition.basisPoints,1500);
    for(const field of ["coupon","customerEligibility","qualifyingOrders","existingOfferPolicy","shippingTreatment","stacking","rounding"]){const r=def();delete r[field];await reject(()=>service.create(proof,input(r)),"BUSINESS_POLICY_REQUIRED");}
    await reject(()=>service.create(proof,{...input(),active:true}),"INVALID_PROMOTION_EDIT");
    await reject(()=>service.create(proof,input(def({active:true}))),"INVALID_PROMOTION_RULE");
  });
  await check("B2G1 selection, grouping and repetition cannot be inferred",async()=>{
    const b=def({kind:"buy_two_get_one",freeSelection:"explicit_units",grouping:"across_eligible_products",repeat:false});delete b.basisPoints;
    const c=await service.create(proof,input(b));assert.equal(c.proposal.definition.freeSelection,"explicit_units");
    for(const k of ["freeSelection","grouping","repeat"]){const d={...b};delete d[k];await reject(()=>service.create(proof,input(d)),"COMPLIMENTARY_ITEM_POLICY_REQUIRED");}
    await reject(()=>service.create(proof,input(def({shippingTreatment:"assume_free"}))),"SHIPPING_POLICY_REQUIRED");
    await reject(()=>service.create(proof,input(def({allowGuest:true,maxUsesPerCustomer:1}))),"VERIFIED_CUSTOMER_REQUIRED_FOR_LIMITS");
  });
  await check("catalogue and stacking references verified; hostile display text rejected",async()=>{
    await reject(()=>service.create(proof,input(def({productScope:"selected",eligibleSkus:["FAKE-999"]}))),"UNKNOWN_PROMOTION_PRODUCT");
    await reject(()=>service.create(proof,input(def({productScope:"selected",eligibleCategories:["unknown"]}))),"UNKNOWN_PROMOTION_CATEGORY");
    await reject(()=>service.create(proof,input(def({stacking:"stack",allowedWith:[crypto.randomUUID()]}))),"UNKNOWN_STACKING_PROMOTION");
    const r=await service.create(proof,input(def({productScope:"selected",eligibleCategories:["office"],excludedSkus:["WORK-002"]})));
    await reject(()=>service.update(proof,{id:r.proposal.id,expectedRevision:1,definition:def({allowedWith:[r.proposal.id]}),idempotencyKey:crypto.randomUUID()}),"SELF_REFERENCING_PROMOTION");
    await reject(()=>service.create(proof,input(def({name:"<script>free</script>"}))),"INVALID_PROMOTION_NAME");
  });
  await check("simultaneous create retries produce one proposal and one audit event",async()=>{
    const i=input(),r=await Promise.all([service.create(proof,i),service.create(proof,i)]);assert.equal(r[0].proposal.id,r[1].proposal.id);assert.equal(r.filter(v=>v.isDuplicate).length,1);
    assert.equal((await service.list(proof)).items.length,1);assert.equal((await service.audit(proof)).events.length,1);
    await reject(()=>service.create(proof,{...i,definition:def({basisPoints:1500})}),"IDEMPOTENCY_KEY_CONFLICT");
  });
  await check("optimistic revisions and idempotent updates prevent lost edits",async()=>{
    const c=await service.create(proof,input()),base={id:c.proposal.id,expectedRevision:1};
    const results=await Promise.allSettled([service.update(proof,{...base,definition:def({basisPoints:1500}),idempotencyKey:crypto.randomUUID()}),service.update(proof,{...base,definition:def({basisPoints:2000}),idempotencyKey:crypto.randomUUID()})]);
    assert.equal(results.filter(r=>r.status==="fulfilled").length,1);assert.equal(results.find(r=>r.status==="rejected").reason.code,"PROMOTION_REVISION_CONFLICT");
    const request={id:c.proposal.id,expectedRevision:2,definition:def({basisPoints:1000}),idempotencyKey:crypto.randomUUID()},r=await service.update(proof,request),again=await service.update(proof,request);
    assert.equal(r.proposal.revision,3);assert.equal(again.isDuplicate,true);assert.equal(again.proposal.revision,3);assert.equal((await service.audit(proof)).events.length,3);
  });
  await check("existing active rules and incomplete legacy drafts handled without mutation",async()=>{
    const c=await service.create(proof,input());await service.engine.activateForTest(c.proposal.id,def());
    await reject(()=>service.update(proof,{id:c.proposal.id,expectedRevision:2,definition:def({basisPoints:1500}),idempotencyKey:crypto.randomUUID()}),"ACTIVE_PROMOTION_READ_ONLY");
    const legacy=await service.engine.saveDraft({name:"Old incomplete draft"});const row=await service.get(proof,legacy.id);assert.equal(row.definition,null);assert.equal(row.validation,"LEGACY_DRAFT_REQUIRES_EXPLICIT_TERMS");
    const repaired=await service.update(proof,{id:legacy.id,expectedRevision:1,definition:def(),idempotencyKey:crypto.randomUUID()});assert.equal(repaired.proposal.active,false);
  });
  await check("sanitized audit is atomic, bounded and contains no secret/session/PII",async()=>{
    const c=await service.create(proof,input());await service.update(proof,{id:c.proposal.id,expectedRevision:1,definition:def({basisPoints:1500}),idempotencyKey:crypto.randomUUID()});
    const log=await service.audit(proof,{ruleId:c.proposal.id,limit:2});assert.equal(log.events.length,2);assert.equal(log.events[0].beforeDigest,log.events[1].afterDigest);assert.match(log.events[0].eventDigest,/^[a-f0-9]{64}$/);
    const text=JSON.stringify(log);assert.ok(!text.includes(admin));assert.ok(!text.includes("owner-session"));assert.ok(!text.includes("@example.invalid"));assert.ok(!text.includes(key));
    await reject(()=>service.audit(proof,{limit:101}),"INVALID_AUDIT_QUERY");
    const before=(await service.list(proof)).items.length;await query(`CREATE FUNCTION nbd_promotion_console.reject_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure';END $$;
      CREATE TRIGGER fail_test_audit BEFORE INSERT ON nbd_promotion_console.audit FOR EACH ROW EXECUTE FUNCTION nbd_promotion_console.reject_test_audit()`);
    await assert.rejects(()=>service.create(proof,input()),/synthetic audit failure/);await query("DROP TRIGGER fail_test_audit ON nbd_promotion_console.audit; DROP FUNCTION nbd_promotion_console.reject_test_audit()");assert.equal((await service.list(proof)).items.length,before);
  });
  await check("router requires server proof, limits payloads and has no activation endpoint",async()=>{
    await http("/offers",{token:null,expected:401});await http("/offers",{method:"POST",body:{...input(),auth:{userId:admin}},expected:422});
    const c=await http("/offers",{method:"POST",body:input()});assert.equal(c.proposal.active,false);
    await http("/offers/"+c.proposal.id+"/activate",{method:"POST",body:{approved:true},expected:404});
    await http("/offers/"+c.proposal.id,{method:"DELETE",expected:404});await http("/offers",{method:"POST",body:{x:"x".repeat(34000)},expected:413});
    await http("/offers/"+c.proposal.id,{method:"PUT",body:{definition:def({basisPoints:1500}),expectedRevision:1,idempotencyKey:crypto.randomUUID()}});
    const list=await http("/offers?limit=1");assert.equal(list.activationEnabled,false);assert.equal(list.items.length,1);
  });
  await check("all four adapters share one snapshot and exclude inactive proposals",async()=>{
    await service.create(proof,input());const a=service.adapters();const snapshots=await Promise.all([a.catalogue(),a.checkout(),a.divv(),a.marketing()]);
    snapshots.forEach(s=>assert.deepEqual(s,snapshots[0]));assert.equal(snapshots[0].conditionalRules.length,0);assert.equal(snapshots[0].canSend,false);assert.equal(snapshots[0].canPromiseCustomerDiscount,false);assert.equal(snapshots[0].shipping.finalPayableCents,null);
    const active=await service.create(proof,input());await service.engine.activateForTest(active.proposal.id,def());const f=await a.divv();assert.equal(f.conditionalRules.length,1);assert.equal(f.conditionalRules[0].eligibilityGuaranteed,false);assert.equal(f.canPromiseCustomerDiscount,false);
    await reject(()=>a.read("arbitrary"),"UNKNOWN_COMMERCIAL_SURFACE");assert.ok(Object.isFrozen(f.conditionalRules[0].terms));
  });
  await check("owned checkout/Divv/marketing facts require server customer proof and are read-only",async()=>{
    const cart=(await query("INSERT INTO carts(user_id,session_token,expires_at)VALUES($1,$2,now()+interval '1 day') RETURNING id",[customer,crypto.randomUUID()])).rows[0].id;
    await query("INSERT INTO cart_items(cart_id,product_id,shape,length,quantity)SELECT $1,id,'Almond','Medium',3 FROM products WHERE sku='WORK-002'",[cart]);
    const rule=await service.create(proof,input());await service.engine.activateForTest(rule.proposal.id,def());
    customerProof=Object.freeze({test:true});const cap=new WeakMap([[customerProof,{userId:customer}]]),adapters=service.adapters({resolveCustomer:p=>{const auth=cap.get(p);if(!auth)throw Object.assign(new Error("AUTHENTICATED_CUSTOMER_REQUIRED"),{code:"AUTHENTICATED_CUSTOMER_REQUIRED",statusCode:401});return auth;},authorizeMarketing:p=>p===customerProof});
    const request={cartId:cart,couponCodes:["SYNTHETIC10"],customerContext:customerProof},all=await Promise.all([adapters.catalogue(request),adapters.checkout(request),adapters.divv(request),adapters.marketing(request)]);
    all.forEach(s=>assert.deepEqual(s,all[0]));assert.equal(all[0].productTotalCents,161730);assert.equal(all[0].canPromiseCustomerDiscount,true);assert.equal(all[0].canPromiseFinalTotal,false);assert.equal(all[0].canSend,false);
    await reject(()=>adapters.checkout({...request,auth:{userId:customer}}),"INVALID_SHARED_FACTS_REQUEST");await reject(()=>adapters.checkout({...request,customerContext:{userId:customer}}),"AUTHENTICATED_CUSTOMER_REQUIRED");
    await reject(()=>service.adapters().checkout(request),"AUTHENTICATED_CUSTOMER_RESOLVER_REQUIRED");
    await reject(()=>service.adapters({resolveCustomer:()=>({userId:customer})}).marketing(request),"MARKETING_CONSENT_REQUIRED");
    const other=await user();const otherAdapters=service.adapters({resolveCustomer:()=>({userId:other})});await reject(()=>otherAdapters.divv(request),"CART_NOT_FOUND");
    assert.equal((await query("SELECT uses FROM nbd_promotions.rules WHERE id=$1",[rule.proposal.id])).rows[0].uses,0);assert.equal((await query("SELECT count(*) AS n FROM nbd_promotions.redemptions")).rows[0].n,"0");assert.equal((await query("SELECT count(*) AS n FROM orders")).rows[0].n,"0");
  });
  await check("invalid backend commercial snapshots fail closed",async()=>{
    const fake={catalogueFacts:async()=>({currency:"INR",products:[{sku:"WORK-002",regularUnitCents:100,currentUnitCents:-1}],conditionalRules:[]}),quote:async()=>{}};
    await reject(()=>createCommercialAdapters(fake).divv(),"INVALID_COMMERCIAL_SNAPSHOT");
  });
  await check("console refuses remote and production-named database pools",async()=>{
    for(const options of [{host:"remote.example.invalid",database:"nbd_ai_test"},{host:"127.0.0.1",database:"production"}])assert.throws(()=>new PromotionConsole({pool:{connect(){},options},identityKey:key}),e=>e.code==="PROMOTION_CONSOLE_LOCAL_TEST_DATABASE_REQUIRED");
    await reject(()=>serveFixture({pool:{options:{...pool.options,database:"nbd_ai_test_phase3"}},identityKey:key}),"DISPOSABLE_FIXTURE_POOL_MISMATCH");
  });
  await check("bounded disposable console serves actual UI and authenticated CRUD with CSRF isolation",async()=>{
    const f=await serveFixture({pool,identityKey:key,ttlMs:2500});
    try{
      const page=await fetch(f.origin);assert.equal(page.status,200);const html=await page.text();assert.match(html,/Synthetic test workspace/);assert.match(html,/Create inactive proposal/);assert.ok(page.headers.get("content-security-policy").includes("frame-ancestors 'none'"));
      const cookie=page.headers.get("set-cookie").split(";")[0];assert.match(page.headers.get("set-cookie"),/HttpOnly/);assert.match(page.headers.get("set-cookie"),/SameSite=Strict/);
      assert.equal((await fetch(f.origin+"/offers")).status,401);
      assert.equal((await fetch(f.origin+"/offers",{headers:{Cookie:cookie,Origin:"https://untrusted.example.invalid"}})).status,403);
      assert.equal((await fetch(f.origin+"/offers",{method:"POST",headers:{Cookie:cookie,"Content-Type":"application/json"},body:JSON.stringify(input())})).status,403);
      const created=await fetch(f.origin+"/offers",{method:"POST",headers:{Cookie:cookie,Origin:f.origin,"Content-Type":"application/json"},body:JSON.stringify(input())});assert.equal(created.status,200);assert.equal((await created.json()).proposal.active,false);
      assert.equal((await fetch(f.origin+"/facts",{headers:{Cookie:cookie}})).status,200);
      const js=await fetch(f.origin+"/fixture.js");assert.equal(js.status,200);assert.match(await js.text(),/expectedRevision/);
      await f.done;
    }finally{await f.close();}
  });
  assert.equal(JSON.stringify((await query("SELECT sku,base_price FROM products ORDER BY sku")).rows),prices);
  console.log(`PROMOTION_CONSOLE_PHASE3B_ACCEPTANCE ${checks} checks passed; real disposable PostgreSQL; inactive proposals only; no provider calls or price changes`);
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(async()=>{if(server)await new Promise(r=>server.close(r));await closePool();});
