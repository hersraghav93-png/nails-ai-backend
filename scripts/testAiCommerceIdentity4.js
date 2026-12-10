'use strict';
require('./withDisposableCheckoutDb').verifyFixture();
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {getPool,query,closePool}=require('../src/db/pool');
const {CustomerSessions}=require('../integrations/ai-commerce/phase4/identity/sessions.cjs');
const {identity}=require('../integrations/ai-commerce/security.cjs');
const pool=getPool(),identityKey=crypto.randomBytes(32).toString('hex');
let clock=Date.now(),checks=0,service,users,verifications=0;
const cookie=r=>r.setCookie.split(';')[0];
const claims=(u,more={})=>({uid:u.firebase_uid,email:u.email,email_verified:true,exp:Math.floor(clock/1000)+3600,...more});
const tokens=new Map();
async function verify(token){verifications++;if(!tokens.has(token))throw Error('fixture rejection');return tokens.get(token);}
async function reset(){await query('TRUNCATE nbd_ai.customer_sessions,nbd_ai.customer_session_quota');clock=Date.now();verifications=0;tokens.clear();service=new CustomerSessions({pool,identityKey,verifyFirebase:verify,now:()=>new Date(clock)});for(const u of users){await query('UPDATE users SET is_active=true WHERE id=$1',[u.id]);await query('DELETE FROM user_roles WHERE user_id=$1',[u.id]);tokens.set(u.firebase_uid,claims(u));}}
async function check(name,fn){await reset();await fn();checks++;console.log('PASS '+name);}
async function login(i=0,body={consent:{support:true,tracking:true,marketing:true,followup:true}},old){return service.session({authorization:'Bearer '+users[i].firebase_uid,cookie:old},body);}
async function main(){
  const dir=path.resolve(__dirname,'../integrations/ai-commerce');
  for(const file of ['schema.sql','phase2.sql','phase4/identity/schema.sql'])await query(fs.readFileSync(path.join(dir,file),'utf8'));
  users=[];for(let i=0;i<2;i++)users.push((await query('INSERT INTO users(firebase_uid,email,email_verified_at) VALUES($1,$2,now()) RETURNING *',['fixture-identity-'+i,`identity${i}@example.invalid`])).rows[0]);
  await check('existing verified email customers map by Firebase UID without identity or user creation side effects',async()=>{
    const before=(await query('SELECT count(*)::int n FROM users')).rows[0].n;
    const r=await login(),c=cookie(r),v=await service.validate(c);
    assert.equal(v.customerId,users[0].id);assert.equal(v.subjectId,identity({identityKey},'website_subject',users[0].id));assert.equal(v.verified,true);assert.equal(verifications,1);
    assert.equal((await query('SELECT count(*)::int n FROM users')).rows[0].n,before);
    assert.equal(JSON.stringify(r.publicSession).includes(users[0].email),false);assert.equal(JSON.stringify(r.publicSession).includes(users[0].id),false);
    const raw=c.split('=')[1],stored=(await query('SELECT * FROM nbd_ai.customer_sessions')).rows[0];assert.ok(!JSON.stringify(stored).includes(raw));assert.equal(stored.token_digest.length,64);
  });
  await check('HTTP-only same-origin cookies have bounded expiry, independent CSRF proof and no domain sharing',async()=>{
    const r=await login();assert.match(r.setCookie,/HttpOnly/);assert.match(r.setCookie,/SameSite=Strict/);assert.match(r.setCookie,/Secure/);assert.match(r.setCookie,/Path=\//);assert.ok(!r.setCookie.includes('Domain='));
    assert.equal(service.verifyCsrf(cookie(r),r.csrfToken),true);assert.throws(()=>service.verifyCsrf(cookie(r),'wrong'),{code:'CUSTOMER_CSRF_REQUIRED'});
    const s=await login(1);assert.throws(()=>service.verifyCsrf(cookie(s),r.csrfToken),{code:'CUSTOMER_CSRF_REQUIRED'});
    assert.ok(Date.parse(r.publicSession.expiresAt)<=clock+1800000);
  });
  await check('guests have separate opaque scope and cannot acquire customer identity or lifecycle permissions',async()=>{
    const g=await service.session({cookie:'unrelated_store_cookie=value'},{consent:{support:true}}),v=await service.validate(cookie(g));assert.equal(v.role,'guest');assert.equal(v.customerId,null);assert.equal(v.subjectId,null);
    assert.equal((await service.scope(cookie(g),'chat')).verified,false);
    await assert.rejects(service.scope(cookie(g),'events'),{code:'CUSTOMER_LIFECYCLE_SCOPE_REQUIRED'});
    await assert.rejects(service.session(undefined,{consent:{tracking:true}}),{code:'GUEST_LIFECYCLE_CONSENT_FORBIDDEN'});
    await assert.rejects(service.session(undefined,{userId:users[0].id}),{code:'SESSION_BODY_REJECTED'});
  });
  await check('invalid tokens unverified email conflicting UID and absent existing account cannot authenticate',async()=>{
    await assert.rejects(service.session('Bearer invalid'),{code:'INVALID_CUSTOMER_TOKEN'});
    tokens.set('unverified',claims(users[0],{email_verified:false}));await assert.rejects(service.session('Bearer unverified'),{code:'VERIFIED_CUSTOMER_CONTACT_REQUIRED'});
    tokens.set('new-user',claims(users[0],{uid:'never-created-uid'}));await assert.rejects(service.session('Bearer new-user'),{code:'VERIFIED_EXISTING_CUSTOMER_REQUIRED'});
    tokens.set('substitute',claims(users[0],{email:users[1].email}));await assert.rejects(service.session('Bearer substitute'),{code:'VERIFIED_CUSTOMER_CONTACT_REQUIRED'});
    await assert.rejects(service.session({authorization:'Bearer x y'}),{code:'AUTH_REQUIRED'});
  });
  await check('verified existing phone customers use the same bounded identity route',async()=>{
    await query('UPDATE users SET phone=$2,phone_verified_at=now() WHERE id=$1',[users[0].id,'+919000000001']);
    tokens.set('phone',claims(users[0],{email_verified:false,phone_number:'+919000000001'}));assert.equal((await service.session('Bearer phone')).publicSession.authenticated,true);
    tokens.set('bad-phone',claims(users[0],{email_verified:false,phone_number:'+919000000002'}));await assert.rejects(service.session('Bearer bad-phone'),{code:'VERIFIED_CUSTOMER_CONTACT_REQUIRED'});
  });
  await check('account switch revokes previous cookie and does not transfer consent or CSRF',async()=>{
    const a=await login(),b=await login(1,{},cookie(a));await assert.rejects(service.validate(cookie(a)),{code:'CUSTOMER_SESSION_EXPIRED_OR_REVOKED'});
    const v=await service.validate(cookie(b));assert.equal(v.customerId,users[1].id);assert.deepEqual(v.consent,{support:false,tracking:false,marketing:false,followup:false});assert.notEqual(a.csrfToken,b.csrfToken);
  });
  await check('logout is idempotent and expired provider tokens cap local session lifetime',async()=>{
    const a=await login();assert.match((await service.revoke(cookie(a))).setCookie,/Max-Age=0/);await service.revoke(cookie(a));await assert.rejects(service.validate(cookie(a)),{code:'CUSTOMER_SESSION_EXPIRED_OR_REVOKED'});
    tokens.set('short',claims(users[0],{exp:Math.floor(clock/1000)+60}));const r=await service.session('Bearer short');clock+=61000;await assert.rejects(service.validate(cookie(r)),{code:'CUSTOMER_SESSION_EXPIRED_OR_REVOKED'});
    tokens.set('expired',claims(users[0],{exp:Math.floor(clock/1000)-1}));await assert.rejects(service.session('Bearer expired'),{code:'INVALID_CUSTOMER_TOKEN'});
  });
  await check('disabled customers and newly assigned admin roles invalidate existing sessions immediately',async()=>{
    let r=await login();await query('UPDATE users SET is_active=false WHERE id=$1',[users[0].id]);await assert.rejects(service.validate(cookie(r)),{code:'CUSTOMER_ACCOUNT_CHANGED'});await assert.rejects(login(),{code:'CUSTOMER_ACCOUNT_CHANGED'});
    await reset();r=await login();await query("INSERT INTO user_roles(user_id,role_id) VALUES($1,'support_staff')",[users[0].id]);await assert.rejects(service.validate(cookie(r)),{code:'CUSTOMER_ACCOUNT_CHANGED'});
  });
  await check('scope consent and per-subject rates survive client recreation and cannot cross scopes',async()=>{
    const r=await login();for(let i=0;i<15;i++)await service.scope(cookie(r),'chat');await assert.rejects(service.scope(cookie(r),'chat'),{code:'CUSTOMER_SCOPE_RATE_LIMITED'});
    assert.equal((await service.scope(cookie(r),'events')).customerId,users[0].id);
    const restored=new CustomerSessions({pool,identityKey,verifyFirebase:verify,now:()=>new Date(clock)});await assert.rejects(restored.scope(cookie(r),'chat'),{code:'CUSTOMER_SCOPE_RATE_LIMITED'});
    await service.consent(cookie(r),{support:false,marketing:false});await assert.rejects(service.scope(cookie(r),'chat'),{code:'CUSTOMER_SUPPORT_CONSENT_REQUIRED'});await assert.rejects(service.scope(cookie(r),'lifecycle'),{code:'CUSTOMER_LIFECYCLE_SCOPE_REQUIRED'});
    await assert.rejects(service.scope(cookie(r),'admin'),{code:'CUSTOMER_SCOPE_REJECTED'});
  });
  await check('duplicate cookies malformed consents and browser identity parameters fail closed',async()=>{
    const r=await login(),c=cookie(r);await assert.rejects(service.validate(c+'; '+c),{code:'CUSTOMER_SESSION_REQUIRED'});
    await assert.rejects(service.consent(c,{tracking:'yes'}),{code:'INVALID_CUSTOMER_CONSENT'});await assert.rejects(service.session(undefined,{consent:false}),{code:'INVALID_CUSTOMER_CONSENT'});
    await assert.rejects(service.session({userId:users[0].id}),{code:'SESSION_INPUT_REJECTED'});
    await assert.rejects(service.session('nbd_customer_session=bad'),{code:'CUSTOMER_SESSION_REQUIRED'});
  });
  await check('default verifier delegates existing Firebase service test hook rather than a parallel auth implementation',async()=>{
    const firebase=require('../src/services/firebaseService');firebase.setTestTokenVerifier(async token=>token==='fixture-default-verifier'?claims(users[0]):null);
    try{const real=new CustomerSessions({pool,identityKey,now:()=>new Date(clock)});assert.equal((await real.session('Bearer fixture-default-verifier')).publicSession.authenticated,true);}finally{firebase.clearTestTokenVerifier();}
  });
  console.log(`Identity Phase 4: ${checks} groups passed; real local SQL, injected/test-hook verification only; no external authentication.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(closePool);
