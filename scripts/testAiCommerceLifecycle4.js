'use strict';
require('./withDisposableCheckoutDb').verifyFixture();
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {getPool,query,closePool}=require('../src/db/pool');
const {CustomerSessions}=require('../integrations/ai-commerce/phase4/identity/sessions.cjs');
const {LifecycleBackend}=require('../integrations/ai-commerce/phase4/lifecycle/backend.cjs');
const {LifecycleScheduler}=require('../integrations/ai-commerce/phase3b/lifecycle/scheduler.cjs');
const {Store}=require('../integrations/ai-commerce/store.cjs');
const {WebsiteEvents}=require('../integrations/ai-commerce/website-events.cjs');
const {EmailMarketing}=require('../integrations/ai-commerce/email-marketing.cjs');
const {identity}=require('../integrations/ai-commerce/security.cjs');
const pool=getPool(),config={identityKey:crypto.randomBytes(32).toString('hex'),toolKey:crypto.randomBytes(32).toString('hex'),dataKey:crypto.randomBytes(32)};
const store=new Store(pool,config),website=new WebsiteEvents(store,config),marketing=new EmailMarketing(store,config);
let clock,users,sessions,backend,scheduler,checks=0,cookies;
const now=()=>new Date(clock),cookie=r=>r.setCookie.split(';')[0];
async function reset(){
  await query('TRUNCATE nbd_ai.website_subjects,nbd_ai.customer_sessions,nbd_ai.customer_session_quota,nbd_ai.saved_products,nbd_ai.requested_followups,nbd_ai.customer_takeovers,nbd_ai.quota RESTART IDENTITY CASCADE');
  const businessTime=new Date(Date.now()+330*60000);businessTime.setUTCHours(12,0,0,0);clock=businessTime.getTime()-330*60000;
  sessions=new CustomerSessions({pool,identityKey:config.identityKey,now,verifyFirebase:async token=>{const u=users.find(u=>u.firebase_uid===token);if(!u)throw Error('fixture reject');return {uid:u.firebase_uid,email:u.email,email_verified:true,exp:Math.floor(clock/1000)+86400};}});
  backend=new LifecycleBackend({pool,config,sessions,website,now});scheduler=new LifecycleScheduler(store,config,{website,marketing,readAuthoritativeState:backend.readAuthoritativeState,now});
  cookies=[];for(const u of users){const r=await sessions.session('Bearer '+u.firebase_uid,{consent:{support:true,tracking:true,marketing:true,followup:true}});cookies.push(cookie(r));await backend.syncWebsiteConsent(cookie(r));}
  await query('UPDATE nbd_ai.lifecycle_controls SET killed=true');
}
async function check(name,fn){await reset();await fn();checks++;console.log('PASS '+name);}
function entity(customerId,id,type){const sub=identity(config,'website_subject',customerId);return {subjectId:sub,customerId,entities:[{digest:identity(config,'website_entity',sub,id),entity:id,type}]};}
async function current(customerId,id,type){const req=entity(customerId,id,type);return (await backend.read(req)).entities[req.entities[0].digest];}
async function cart(customerId,items=true){const c=(await query('INSERT INTO carts(user_id,session_token,expires_at) VALUES($1,$2,$3) RETURNING *',[customerId,crypto.randomUUID(),new Date(clock+86400000)])).rows[0];if(items)await query("INSERT INTO cart_items(cart_id,product_id,shape,length,quantity) SELECT $1,id,'Almond','Short',1 FROM products WHERE sku='WORK-002'",[c.id]);return c;}
async function makeDue(){await scheduler.discover();await query('UPDATE nbd_ai.website_events SET occurred_at=$1',[new Date(clock-3600000)]);await query('UPDATE nbd_ai.lifecycle_jobs SET available_at=$1',[new Date(clock-60000)]);await query('UPDATE nbd_ai.lifecycle_controls SET killed=false');const local=new Date(clock+330*60000);if(local.getUTCHours()>=21||local.getUTCHours()<9){local.setUTCHours(12,0,0,0);clock=local.getTime()-330*60000;}}
async function main(){
  const dir=path.resolve(__dirname,'../integrations/ai-commerce');for(const file of ['schema.sql','phase2.sql','phase3b/lifecycle/schema.sql','phase4/identity/schema.sql','phase4/lifecycle/schema.sql'])await query(fs.readFileSync(path.join(dir,file),'utf8'));
  users=[];for(let i=0;i<2;i++)users.push((await query('INSERT INTO users(firebase_uid,email,email_verified_at) VALUES($1,$2,now()) RETURNING *',['fixture-lifecycle-'+i,`lifecycle${i}@example.invalid`])).rows[0]);
  await check('saved-product ownership comes from real product and customer rows; IDs never substitute identity',async()=>{
    const saved=await backend.saveProduct(cookies[0],{sku:'WORK-002'});assert.equal(saved.saved,true);assert.equal((await backend.saved(cookies[0]))[0].id,saved.id);assert.equal((await backend.saved(cookies[1])).length,0);
    const duplicate=await backend.saveProduct(cookies[0],{sku:'WORK-002'});assert.equal(duplicate.id,saved.id);assert.equal(duplicate.version,saved.version);
    assert.equal((await current(users[0].id,saved.id,'product_saved')).saved,true);assert.equal((await current(users[1].id,saved.id,'product_saved')).owned,false);
    assert.equal(await backend.verifyEntity(identity(config,'website_subject',users[1].id),saved.id,'product_saved'),false);
    await assert.rejects(backend.saveProduct(cookies[0],{sku:'UNKNOWN-999'}),{code:'PRODUCT_NOT_FOUND'});
    assert.equal((await query("SELECT count(*)::int n FROM nbd_ai.website_events WHERE type='product_saved'")).rows[0].n,1);
  });
  await check('unsaving and backend availability changes suppress fresh lifecycle review',async()=>{
    const saved=await backend.saveProduct(cookies[0],{sku:'WORK-002'});await backend.saveProduct(cookies[0],{sku:'WORK-002',saved:false});assert.equal((await current(users[0].id,saved.id,'product_saved')).saved,false);
    await makeDue();assert.equal((await scheduler.tick()).results[0].reason,'PRODUCT_NO_LONGER_SAVED');
    await query("UPDATE products SET is_available=false WHERE sku='WORK-002'");assert.equal((await current(users[0].id,saved.id,'product_saved')).current,false);await query("UPDATE products SET is_available=true WHERE sku='WORK-002'");
  });
  await check('requested follow-up is durable, concurrently idempotent, owned and withdrawal-aware',async()=>{
    const requests=await Promise.all(Array.from({length:5},()=>backend.requestFollowup(cookies[0],{kind:'sizing',idempotencyKey:'fixture-followup-123'})));assert.equal(new Set(requests.map(r=>r.id)).size,1);
    const id=requests[0].id;assert.equal((await current(users[0].id,id,'followup_requested')).followupRequested,true);assert.equal((await current(users[1].id,id,'followup_requested')).owned,false);
    await assert.rejects(backend.requestFollowup(cookies[0],{kind:'booking',idempotencyKey:'fixture-followup-123'}),{code:'FOLLOWUP_IDEMPOTENCY_CONFLICT'});
    await assert.rejects(backend.withdrawFollowup(cookies[1],id),{code:'FOLLOWUP_NOT_FOUND'});await backend.withdrawFollowup(cookies[0],id);assert.equal((await current(users[0].id,id,'followup_requested')).followupRequested,false);
    assert.equal((await query("SELECT count(*)::int n FROM nbd_ai.website_events WHERE type='followup_requested'")).rows[0].n,1);
  });
  await check('separate customer follow-up keys cannot collide and expired requests fail current-state checks',async()=>{
    const a=await backend.requestFollowup(cookies[0],{kind:'booking',idempotencyKey:'same-key-12345'}),b=await backend.requestFollowup(cookies[1],{kind:'booking',idempotencyKey:'same-key-12345'});assert.notEqual(a.id,b.id);
    await query('UPDATE nbd_ai.requested_followups SET expires_at=$2 WHERE id=$1',[a.id,new Date(clock-1)]);assert.equal((await current(users[0].id,a.id,'followup_requested')).current,false);
  });
  await check('real carts orders checkout receipts ownership conversion emptiness and expiry are authoritative',async()=>{
    const c=await cart(users[0].id),s=await current(users[0].id,c.id,'cart_updated');assert.equal(s.owned,true);assert.equal(s.emptyCart,false);assert.equal(s.converted,false);assert.equal((await current(users[1].id,c.id,'cart_updated')).owned,false);
    const o=(await query(`INSERT INTO orders(order_number,user_id,customer_name,customer_phone,shipping_address,subtotal,total_amount)
      VALUES($1,$2,'Fixture','+919000000001','{}',599,599) RETURNING id`,['FIXTURE-'+crypto.randomBytes(8).toString('hex'),users[0].id])).rows[0];
    await query('INSERT INTO checkout_attempts(attempt_hash,request_hash,cart_id,order_id) VALUES($1,$2,$3,$4)',[crypto.randomBytes(32).toString('hex'),crypto.randomBytes(32).toString('hex'),c.id,o.id]);assert.equal((await current(users[0].id,c.id,'checkout_started')).converted,true);assert.equal((await current(users[1].id,o.id,'order_completed')).owned,false);assert.equal((await current(users[0].id,o.id,'order_completed')).owned,true);
    const empty=await cart(users[0].id,false);assert.equal((await current(users[0].id,empty.id,'cart_updated')).emptyCart,true);await query('UPDATE carts SET expires_at=$2 WHERE id=$1',[empty.id,new Date(clock-1)]);assert.equal((await current(users[0].id,empty.id,'cart_updated')).current,false);
  });
  await check('strict entity digest account binding and current backend role prevent ownership forgery',async()=>{
    const req=entity(users[0].id,users[0].id,'customer_registered');assert.equal((await backend.read(req)).customerVerified,true);
    await assert.rejects(backend.read({...req,customerId:users[1].id}),{code:'WORKFLOW_IDENTITY_REJECTED'});req.entities[0].digest='a'.repeat(64);await assert.rejects(backend.read(req),{code:'WORKFLOW_ENTITY_MISMATCH'});
    await query('UPDATE users SET is_active=false WHERE id=$1',[users[0].id]);await assert.rejects(backend.read(entity(users[0].id,users[0].id,'customer_registered')),{code:'VERIFIED_EXISTING_CUSTOMER_REQUIRED'});await query('UPDATE users SET is_active=true WHERE id=$1',[users[0].id]);
  });
  await check('optional consent sync uses existing erasure semantics and prevents stale job review',async()=>{
    await backend.saveProduct(cookies[0],{sku:'WORK-002'});await makeDue();const result=await scheduler.tick();assert.equal(result.results[0].status,'review');
    await sessions.consent(cookies[0],{tracking:false,marketing:false});await backend.syncWebsiteConsent(cookies[0]);assert.equal((await scheduler.review(result.results[0].id)).reason,'CONSENT_REVOKED_OR_VERSION_CHANGED');
    const e=(await query('SELECT * FROM nbd_ai.website_events LIMIT 1')).rows[0];assert.ok(e.erased_at);await assert.rejects(backend.saveProduct(cookies[0],{sku:'WORK-002'}),{code:'CUSTOMER_LIFECYCLE_SCOPE_REQUIRED'});
    assert.equal((await backend.saveProduct(cookies[0],{sku:'WORK-002',saved:false})).saved,false);
  });
  await check('human takeover bypasses optional consent and suppresses outstanding automation',async()=>{
    const r=await backend.requestFollowup(cookies[0],{kind:'custom_design',idempotencyKey:'human-followup-123'});await sessions.consent(cookies[0],{support:false,tracking:false,marketing:false,followup:false});
    assert.equal((await backend.pause(cookies[0])).paused,true);assert.equal((await current(users[0].id,r.id,'followup_requested')).takeover,true);assert.equal((await backend.withdrawFollowup(cookies[0],r.id)).state,'withdrawn');
  });
  await check('new backend adapter supports real scheduler review without model transport or invented offers',async()=>{
    const saved=await backend.saveProduct(cookies[0],{sku:'WORK-002'});await makeDue();const j=(await scheduler.tick()).results[0];assert.equal(j.status,'review');assert.equal((await scheduler.review(j.id)).review.kind,'saved_product');
    await backend.saveProduct(cookies[0],{sku:'WORK-002',saved:false});assert.equal((await scheduler.review(j.id)).reason,'PRODUCT_NO_LONGER_SAVED');
    assert.equal((await current(users[0].id,crypto.randomUUID(),'offer_review')).owned,false);
    assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.outbox')).rows[0].n,0);assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.budget_reservations')).rows[0].n,0);assert.ok(saved.id);
  });
  await check('a newly owned order containing a saved product suppresses reminder without claiming payment status',async()=>{
    const s=await backend.saveProduct(cookies[0],{sku:'WORK-002'});
    for(const u of [users[1],users[0]]){
      const o=(await query(`INSERT INTO orders(order_number,user_id,customer_name,customer_phone,shipping_address,subtotal,total_amount,created_at)
        VALUES($1,$2,'Fixture','+919000000001','{}',599,599,$3) RETURNING id`,['SAVED-'+crypto.randomBytes(8).toString('hex'),u.id,new Date(clock+1000)])).rows[0];
      await query(`INSERT INTO order_items(order_id,product_id,product_name,sku,unit_price,quantity,total_price,variant_details)
        SELECT $1,id,name,sku,599,1,599,'{}' FROM products WHERE sku='WORK-002'`,[o.id]);
      assert.equal((await current(users[0].id,s.id,'product_saved')).converted,u.id===users[0].id);
    }
    await makeDue();assert.equal((await scheduler.tick()).results[0].reason,'CUSTOMER_STATE_CONVERTED_OR_EMPTY');
  });
  console.log(`Lifecycle Phase 4: ${checks} groups passed; real fixture ownership/saved/follow-up state and scheduler; no provider calls.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(closePool);
