'use strict';
require('./withDisposableCheckoutDb').verifyFixture();
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {getPool,query,closePool}=require('../src/db/pool');
const {Store}=require('../integrations/ai-commerce/store.cjs');
const {WebsiteEvents}=require('../integrations/ai-commerce/website-events.cjs');
const {EmailMarketing}=require('../integrations/ai-commerce/email-marketing.cjs');
const {identity,seal}=require('../integrations/ai-commerce/security.cjs');
const {LifecycleScheduler}=require('../integrations/ai-commerce/phase3b/lifecycle/scheduler.cjs');
const config={identityKey:crypto.randomBytes(32).toString('hex'),toolKey:crypto.randomBytes(32).toString('hex'),opsKey:crypto.randomBytes(32).toString('hex'),dataKey:crypto.randomBytes(32)};
const store=new Store(getPool(),config),website=new WebsiteEvents(store,config),marketing=new EmailMarketing(store,config,{approvedTestEmails:['fixture@example.invalid','other@example.invalid']});
let clock,readMode,overrides,checks=0,scheduler,reads,hook;
const now=()=>new Date(clock);
async function readState(request){
  reads++;if(hook){const fn=hook;hook=null;await fn();}
  if(readMode==='error')throw Object.assign(Error('private provider detail never log this'),{code:'FIXTURE_BACKEND_UNAVAILABLE'});
  return {subjectId:request.subjectId,customerVerified:true,verifiedAt:readMode==='stale'?new Date(clock-31000).toISOString():now().toISOString(),
    entities:Object.fromEntries(request.entities.map(e=>[e.digest,{owned:true,current:true,takeover:false,version:'fixture-v1',converted:false,emptyCart:false,saved:true,registered:true,followupRequested:true,offerActive:false,offerOwnerApproved:false,...overrides}]))};
}
async function reset(){
  await query('TRUNCATE nbd_ai.website_subjects,nbd_ai.quota,nbd_ai.audit RESTART IDENTITY CASCADE');
  await query('UPDATE nbd_ai.lifecycle_controls SET killed=true');
  clock=Date.parse('2026-12-08T06:30:00Z');readMode='ok';overrides={};reads=0;hook=null;
  scheduler=new LifecycleScheduler(store,config,{website,marketing,readAuthoritativeState:readState,now});
}
async function check(name,fn){await reset();await fn();checks++;console.log('PASS '+name);}
async function subject(id='fixture-customer',purposes=['tracking','marketing','followup']){
  const s=await website.session({verified:true,role:'customer',id});
  for(const purpose of purposes)s.token=(await website.consent(s.token,purpose,true,'Fixture explicit optional consent evidence')).token;
  return s;
}
async function event(s,type='cart_updated',entity='owned-cart-fixture',age=3600000){
  const result=await scheduler.capture(s.token,{id:crypto.randomUUID(),type,entity,skus:['WORK-002']},{source:['customer_registered','order_completed'].includes(type)?'backend':'browser',verifyEntity:async(subject,id)=>subject===s.subjectId&&id.startsWith('owned-')});
  await query('UPDATE nbd_ai.website_events SET occurred_at=$2,expires_at=$3 WHERE id=$1',[result.eventId,new Date(clock-age),new Date(clock+7*86400000)]);
  await query('UPDATE nbd_ai.lifecycle_jobs SET available_at=$2 WHERE event_id=$1',[result.eventId,new Date(clock-age+(['cart_updated','product_saved','checkout_started'].includes(type)?2700000:0))]);
  return (await query('SELECT * FROM nbd_ai.lifecycle_jobs WHERE event_id=$1',[result.eventId])).rows[0];
}
async function enable(){await query('UPDATE nbd_ai.lifecycle_controls SET killed=false');}
async function prepare(type='cart_updated'){const s=await subject();const j=await event(s,type);await enable();await scheduler.tick();return {s,j:(await query('SELECT * FROM nbd_ai.lifecycle_jobs WHERE id=$1',[j.id])).rows[0]};}
async function main(){
  const dir=path.resolve(__dirname,'../integrations/ai-commerce');
  for(const file of ['schema.sql','phase2.sql','phase3b/lifecycle/schema.sql'])await query(fs.readFileSync(path.join(dir,file),'utf8'));
  await check('disabled by default; intake composes existing authenticated website validation',async()=>{
    const s=await subject();const j=await event(s);assert.equal((await scheduler.tick()).results.length,0);assert.equal(reads,0);
    assert.equal((await query('SELECT status FROM nbd_ai.lifecycle_jobs WHERE id=$1',[j.id])).rows[0].status,'scheduled');
    await assert.rejects(scheduler.capture('forged',{id:crypto.randomUUID(),type:'cart_updated',entity:'owned-cart',skus:[]}),{code:'INVALID_WEBSITE_SESSION'});
    await assert.rejects(scheduler.capture(s.token,{id:crypto.randomUUID(),type:'cart_updated',entity:'other-customer-cart',skus:[]},{verifyEntity:async()=>false}),{code:'ENTITY_OWNERSHIP_REQUIRED'});
    await assert.rejects(scheduler.capture(s.token,{id:crypto.randomUUID(),type:'customer_registered',entity:'account',skus:[]}),{code:'BACKEND_EVENT_REQUIRED'});
  });
  await check('event discovery is durable and concurrent duplicate discovery schedules once',async()=>{
    const s=await subject();const r=await website.record(s.token,{id:crypto.randomUUID(),type:'cart_updated',entity:'owned-cart',skus:[]},{verifyEntity:async()=>true});
    const results=await Promise.all(Array.from({length:8},()=>scheduler.discover()));
    assert.equal(results.reduce((n,r)=>n+r.inserted,0),1);assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.lifecycle_jobs WHERE event_id=$1',[r.eventId])).rows[0].n,1);
    const restored=new LifecycleScheduler(store,config,{website,marketing,readAuthoritativeState:readState,now});assert.equal((await restored.list()).length,1);
  });
  await check('six triggers prepare only review jobs with no provider outbox or commercial claims',async()=>{
    for(const [i,type]of ['cart_updated','product_saved','checkout_started','customer_registered','followup_requested'].entries()){
      const s=await subject('customer-'+i),j=await event(s,type);await enable();const r=await scheduler.tick();assert.equal(r.results[0].status,'review',type);
      const review=await scheduler.review(j.id);assert.equal(review.sendAllowed,false);assert.deepEqual(review.review.commercialClaims,[]);assert.ok(review.review.body.length>80);
      assert.ok(!JSON.stringify(review).includes('customer-'+i));
    }
    const s=await subject('offer-customer'),j=await scheduler.enqueueOfferReview(s.subjectId,{reference:'offer-fixture',triggerId:'offer-trigger-123'});
    overrides={offerActive:true,offerOwnerApproved:true};assert.equal((await scheduler.tick()).results[0].status,'review');assert.equal((await scheduler.review(j.id)).review.kind,'offer_review');
    assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.outbox')).rows[0].n,0);
    assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.budget_reservations')).rows[0].n,0);
  });
  await check('abandonment waits 45 minutes and IST quiet hours defer without preparing',async()=>{
    const s=await subject(),j=await event(s,'cart_updated','owned-cart',5*60000);await enable();assert.equal((await scheduler.tick()).results.length,0);
    clock=Date.parse('2026-12-08T16:30:00Z');await query('UPDATE nbd_ai.lifecycle_jobs SET available_at=$1',[now()]);
    const deferred=(await scheduler.tick()).results[0];assert.equal(deferred.reason,'LIFECYCLE_QUIET_TIME');
    assert.equal((await query('SELECT attempts FROM nbd_ai.lifecycle_jobs WHERE id=$1',[j.id])).rows[0].attempts,0);
    assert.equal(new Date((await query('SELECT available_at FROM nbd_ai.lifecycle_jobs WHERE id=$1',[j.id])).rows[0].available_at).toISOString(),'2026-12-09T03:30:00.000Z');
    clock=Date.parse('2026-12-09T03:30:00Z');assert.equal((await scheduler.tick()).results[0].status,'review');
  });
  await check('frequency serializes concurrent jobs per subject and defers the second for a day',async()=>{
    const s=await subject();await event(s,'cart_updated','owned-cart');await event(s,'product_saved','owned-save');await enable();
    const workers=await Promise.all([scheduler.tick(1),scheduler.tick(1)]),results=workers.flatMap(w=>w.results);
    assert.equal(results.filter(r=>r.status==='review').length,1);assert.equal(results.filter(r=>r.reason==='LIFECYCLE_FREQUENCY_CAP').length,1);
    clock+=86400000;assert.equal((await scheduler.tick()).results[0].status,'review');
  });
  await check('current consent version and follow-up permission suppress scheduled and reviewed jobs',async()=>{
    let {s,j}=await prepare();await website.consent(s.token,'marketing',false,'Fixture revoked marketing permission');
    assert.equal((await scheduler.review(j.id)).reason,'CONSENT_REVOKED_OR_VERSION_CHANGED');
    await reset();s=await subject('no-followup',['tracking','marketing']);j=await event(s,'followup_requested');await enable();assert.equal((await scheduler.tick()).results[0].reason,'FOLLOWUP_PERMISSION_REQUIRED');
    await reset();s=await subject('no-tracking',['marketing']);await website.record(s.token,{id:crypto.randomUUID(),type:'product_saved',entity:'saved-fixture',skus:[]}).then(()=>assert.fail('tracking should reject'),e=>assert.equal(e.code,'TRACKING_CONSENT_REQUIRED'));
  });
  await check('backend ownership current state conversion empty cart saved state and human takeover fail closed',async()=>{
    const cases=[['cart_updated',{owned:false},'AUTHORITATIVE_ENTITY_OR_TAKEOVER_REJECTED'],['cart_updated',{current:false},'AUTHORITATIVE_ENTITY_OR_TAKEOVER_REJECTED'],['cart_updated',{takeover:true},'AUTHORITATIVE_ENTITY_OR_TAKEOVER_REJECTED'],['cart_updated',{takeover:undefined},'AUTHORITATIVE_ENTITY_OR_TAKEOVER_REJECTED'],['cart_updated',{converted:true},'CUSTOMER_STATE_CONVERTED_OR_EMPTY'],['cart_updated',{emptyCart:true},'CUSTOMER_STATE_CONVERTED_OR_EMPTY'],['product_saved',{saved:false},'PRODUCT_NO_LONGER_SAVED'],['followup_requested',{followupRequested:false},'FOLLOWUP_NO_LONGER_REQUESTED'],['customer_registered',{registered:false},'BACKEND_REGISTRATION_REQUIRED']];
    for(const[type,state,reason]of cases){await reset();const s=await subject();await event(s,type);overrides=state;await enable();assert.equal((await scheduler.tick()).results[0].reason,reason);}
  });
  await check('newer entity event and completed order supersede earlier abandonment',async()=>{
    const s=await subject();const old=await event(s);clock+=1000;await event(s);await enable();await scheduler.tick();assert.equal((await query('SELECT reason FROM nbd_ai.lifecycle_jobs WHERE id=$1',[old.id])).rows[0].reason,'LIFECYCLE_ENTITY_EVENT_SUPERSEDED');
    await reset();const t=await subject();const j=await event(t);await website.record(t.token,{id:crypto.randomUUID(),type:'order_completed',entity:'owned-cart-fixture',skus:[]},{source:'backend',verifyEntity:async()=>true});await enable();await scheduler.tick();assert.equal((await query('SELECT reason FROM nbd_ai.lifecycle_jobs WHERE id=$1',[j.id])).rows[0].reason,'LIFECYCLE_ENTITY_EVENT_SUPERSEDED');
  });
  await check('lease is exclusive, crash recovery reclaims it, stale workers cannot finish',async()=>{
    const s=await subject();await event(s);await enable();const first=await scheduler.claim();assert.ok(first);assert.equal(await scheduler.claim(),null);
    clock+=61000;const second=await scheduler.claim();assert.notEqual(second.lease_id,first.lease_id);
    await assert.rejects(scheduler.process(first),{code:'LIFECYCLE_LEASE_LOST'});assert.equal((await scheduler.process(second)).status,'review');
  });
  await check('backend failures retry durably and exhaust to sanitized deadletters',async()=>{
    const s=await subject();const j=await event(s);await enable();readMode='error';
    for(let i=0;i<3;i++){await scheduler.tick();clock+=10000;}
    const saved=(await query('SELECT * FROM nbd_ai.lifecycle_jobs WHERE id=$1',[j.id])).rows[0];assert.equal(saved.status,'dead');assert.equal(saved.attempts,3);assert.equal(saved.reason,'LIFECYCLE_RETRY_EXHAUSTED');assert.ok(!JSON.stringify(await scheduler.list()).includes('private provider'));
  });
  await check('stale snapshot, malformed trusted state, and encrypted identity tampering never prepare',async()=>{
    const s=await subject();const j=await event(s);await enable();readMode='stale';assert.equal((await scheduler.tick()).results[0].reason,'LIFECYCLE_AUTHORITATIVE_STATE_REQUIRED');
    readMode='ok';clock+=10000;await query('UPDATE nbd_ai.website_subjects SET ciphertext=$2 WHERE id=$1',[s.subjectId,seal(config,{customerId:'different-customer'},s.subjectId)]);assert.equal((await scheduler.tick()).results[0].reason,'LIFECYCLE_CUSTOMER_BINDING_REJECTED');
    assert.equal((await query('SELECT review_ciphertext FROM nbd_ai.lifecycle_jobs WHERE id=$1',[j.id])).rows[0].review_ciphertext,null);
  });
  await check('kill or consent changes during backend read win before review commit',async()=>{
    let s=await subject();await event(s);await enable();hook=async()=>query('UPDATE nbd_ai.lifecycle_controls SET killed=true');assert.equal((await scheduler.tick()).results[0].reason,'LIFECYCLE_KILLED');
    await reset();s=await subject();await event(s);await enable();hook=async()=>website.consent(s.token,'tracking',false,'Fixture consent revoked during backend state read');assert.equal((await scheduler.tick()).results[0].reason,'CONSENT_REVOKED_OR_VERSION_CHANGED');
  });
  await check('inactive or unapproved offer reviews remain suppressed and duplicate triggers deduplicate',async()=>{
    const s=await subject();const a=await scheduler.enqueueOfferReview(s.subjectId,{reference:'offer-fixture',triggerId:'unique-trigger-123'}),b=await scheduler.enqueueOfferReview(s.subjectId,{reference:'offer-fixture',triggerId:'unique-trigger-123'});assert.equal(a.id,b.id);await enable();assert.equal((await scheduler.tick()).results[0].reason,'ACTIVE_OWNER_APPROVED_OFFER_REQUIRED');
    assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.lifecycle_jobs')).rows[0].n,1);
  });
  await check('existing double opt-in suppression and contact ownership rules compose with review jobs',async()=>{
    const {s,j}=await prepare();const c=await marketing.requestOptIn(s.subjectId,'fixture@example.invalid','Fixture explicit email marketing opt-in');
    assert.equal((await scheduler.emailEligibility(j.id,c.contactId)).reason,'DOUBLE_OPT_IN_REQUIRED');await marketing.confirm(c.confirmationToken);assert.equal((await scheduler.emailEligibility(j.id,c.contactId)).eligible,true);
    const other=await subject('other-customer');const contact=await marketing.requestOptIn(other.subjectId,'other@example.invalid','Fixture other customer double opt-in');await marketing.confirm(contact.confirmationToken);await assert.rejects(scheduler.emailEligibility(j.id,contact.contactId),{code:'LIFECYCLE_CONTACT_OWNERSHIP_REJECTED'});
    await marketing.unsubscribe(await marketing.unsubscribeToken(c.contactId));assert.equal((await scheduler.emailEligibility(j.id,c.contactId)).reason,'DOUBLE_OPT_IN_REQUIRED');
    assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.outbox')).rows[0].n,0);
  });
  await check('review opens recheck backend takeover and global kill, and sanitized list hides identities',async()=>{
    let {j}=await prepare();overrides={takeover:true};assert.equal((await scheduler.review(j.id)).reason,'AUTHORITATIVE_ENTITY_OR_TAKEOVER_REJECTED');
    await reset();({j}=await prepare());await query('UPDATE nbd_ai.lifecycle_controls SET killed=true');assert.equal((await scheduler.review(j.id)).reason,'LIFECYCLE_KILLED');
    const rows=await scheduler.list();assert.ok(!Object.hasOwn(rows[0],'subject_id'));assert.ok(!Object.hasOwn(rows[0],'ciphertext'));assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.outbox')).rows[0].n,0);
  });
  await check('expiry erasure and later quiet hours also prevent preview use',async()=>{
    let {j}=await prepare();await query('UPDATE nbd_ai.lifecycle_jobs SET expires_at=$2 WHERE id=$1',[j.id,new Date(clock-1)]);assert.equal((await scheduler.review(j.id)).reason,'LIFECYCLE_EVENT_EXPIRED');
    await reset();({j}=await prepare());await query('UPDATE nbd_ai.website_events SET erased_at=$2,ciphertext=$3 WHERE id=$1',[j.event_id,now(),seal(config,{erased:true},j.event_id)]);assert.equal((await scheduler.review(j.id)).reason,'LIFECYCLE_EVENT_EXPIRED');
    await reset();({j}=await prepare());clock=Date.parse('2026-12-08T16:30:00Z');assert.equal((await scheduler.review(j.id)).status,'deferred');assert.equal((await scheduler.emailEligibility(j.id,'unbound-contact')).status,'deferred');
    assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.outbox')).rows[0].n,0);
  });
  console.log(`Lifecycle Phase 3B: ${checks} groups passed; no provider, live messages, paid inference or production database used.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(closePool);
