'use strict';
require('./withDisposableCheckoutDb').verifyFixture();
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process'),express=require('express');
const {getPool,query,closePool}=require('../src/db/pool');const dir=path.resolve(__dirname,'../integrations/ai-commerce/phase5');let server,checks=0;const originalFetch=global.fetch,localFetch=require('./release5HttpFixture.cjs').fetch;
async function check(name,fn){await fn();checks++;console.log('PASS '+name);}
async function main(){
 const revision=process.env.NBD_TEST_PACKAGE_SHA;
 if(revision)assert.match(revision,/^[0-9a-f]{40}$/);
 const artifact=path.join(dir,'out',revision?'regional-'+revision.slice(0,12):'','backend');
 if(revision){
  const m=JSON.parse(fs.readFileSync(path.join(artifact,'../manifest.json')));
  assert.equal(m.source,revision);assert.equal(m.files.length,73);
  const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
  assert.equal(hash(JSON.stringify(m.files)),m.artifactHash);
  for(const file of m.files)assert.equal(hash(fs.readFileSync(path.join(artifact,file.name))),file.sha256);
  console.log('PASS regional package verified '+m.artifactHash);
 }
 const {migrate}=require('../integrations/ai-commerce/phase5/migrate.cjs');const pool=getPool();
 await check('real disposable pg_dump/pg_restore verifies backup before additive migration',async()=>{
  const backup=path.join(path.dirname(process.env.NBD_CHECKOUT_TEST_DATA),'release5.dump');
  for(const [exe,args]of [['pg_dump',['-Fc','-f',backup]],['createdb',['--maintenance-db=postgres','checkout_restore5']],['pg_restore',['--exit-on-error','--dbname=checkout_restore5',backup]]]){const r=spawnSync(path.join('D:/PostgreSQL/18/bin',exe),args,{env:process.env,windowsHide:true,encoding:'utf8',timeout:60000});assert.equal(r.status,0,exe+': '+r.stderr);}
  const restored=new(require('pg').Pool)({database:'checkout_restore5'});try{assert.equal((await restored.query('SELECT count(*)::int n FROM products')).rows[0].n,(await query('SELECT count(*)::int n FROM products')).rows[0].n);assert.equal((await restored.query('SELECT count(*)::int n FROM users')).rows[0].n,0);}finally{await restored.end();}
 });
 await check('explicit migration ledger is atomic idempotent and rejects checksum drift',async()=>{
  assert.equal((await migrate(pool)).status,'pending');await assert.rejects(migrate(pool,{apply:true}),/RESTORE_RECEIPT/);
  await migrate(pool,{apply:true,backup:{environment:'staging',database:process.env.PGDATABASE,restoreVerified:true}});assert.equal((await migrate(pool,{apply:true})).status,'applied');
  await query("UPDATE public.nbd_release_migrations SET checksum='bad'");await assert.rejects(migrate(pool),/CHECKSUM_DRIFT/);await query('UPDATE public.nbd_release_migrations SET checksum=$1',[require('../integrations/ai-commerce/phase5/migrate.cjs').checksum]);
 });
 await check('scoped runtime grants allow support data and reject product/user/order writes',async()=>{
  await query(fs.readFileSync(path.join(dir,'migrations/011_scoped_runtime.sql'),'utf8'));const db=await pool.connect();try{await db.query('SET ROLE nbd_divv2_runtime');await db.query('SELECT sku FROM products LIMIT 1');await db.query('SELECT * FROM nbd_ai.controls');for(const sql of ['UPDATE products SET base_price=1','UPDATE users SET is_active=false','DELETE FROM orders'])await assert.rejects(db.query(sql),e=>e.code==='42501');}finally{await db.query('RESET ROLE');db.release();}
 });
 const key=()=>crypto.randomBytes(32).toString('hex'),origin='https://nailsbydivya-staging.pages.dev',backend='https://nailsbydivya-staging-api.onrender.com';
 const env={NBD5_ENABLED:'true',NBD5_OPERATOR_ENABLED:'true',NBD5_STOREFRONT_ORIGIN:origin,NBD5_BACKEND_ORIGIN:backend,NBD5_PROXY_KEY:key(),NBD5_IDENTITY_KEY:key(),NBD5_CSRF_KEY:key(),NBD5_OPERATOR_KEY:key(),NBD5_DATA_KEY:crypto.randomBytes(32).toString('base64')};
 const app=express();app.use(['/commerce','/operator/api'],require(path.join(artifact,'integrations/ai-commerce/phase5/mount.cjs')).createReleaseMount({env,pool}));app.use('/',revision?require(path.join(artifact,'index.js')):require('../index'));server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const local='http://127.0.0.1:'+server.address().port;
 global.fetch=(input,options={})=>{const u=new URL(input.url||input);return u.origin===backend?localFetch(local+u.pathname+u.search,{...options,headers:{...options.headers,Host:new URL(backend).host}}):originalFetch(input,options);};
 const request=(route,body,extra={})=>localFetch(local+route,{method:body===undefined?'GET':'POST',headers:{Host:new URL(backend).host,Origin:origin,'Content-Type':'application/json','X-NBD-Edge-Key':env.NBD5_PROXY_KEY,'X-NBD-Site-Origin':origin,...extra},body:body===undefined?undefined:JSON.stringify(body)});
 await check('release flags proxy binding origin and website kill fail closed',async()=>{
  env.NBD5_ENABLED='false';assert.equal((await request('/commerce/session',{})).status,404);env.NBD5_ENABLED='true';
  assert.equal((await request('/commerce/session',{}, {'X-NBD-Edge-Key':'foreign'})).status,403);assert.equal((await request('/commerce/session',{}, {Origin:'https://evil.invalid'})).status,403);
  const paused=await request('/commerce/session',{consent:true});assert.equal(paused.status,503,await paused.text());await query('UPDATE nbd_ai.website_release_controls SET website_enabled=true');
 });
 let cookie,csrf;
 await check('actual release runtime issues Secure guest session and grounded reply without fixture routes',async()=>{
  const r=await request('/commerce/session',{consent:true}),j=await r.json();assert.equal(r.status,200,JSON.stringify(j));assert.match(r.headers.get('set-cookie'),/Secure/);cookie=r.headers.get('set-cookie').split(';')[0];csrf=j.csrfToken;
  const reply=await request('/commerce/message',{text:'WORK-002 price',requestId:crypto.randomUUID()},{Cookie:cookie,'X-CSRF-Token':csrf});const data=await reply.json();assert.equal(reply.status,200,JSON.stringify(data));assert.equal(data.draft.products[0].unitPrice,599);assert.equal(data.draft.provider,'deterministic');assert.equal(data.sendAllowed,false);
  assert.equal((await request('/commerce/session',{consent:{support:true,marketing:true}})).status,403);assert.equal((await request('/commerce/message',{text:'help',requestId:crypto.randomUUID()},{Cookie:cookie})).status,403);
  assert.equal((await request('/operator/api/dashboard')).status,401);
 });
 const firebase=require(path.join(artifact,'src/services/firebaseService'));const admin=(await query("INSERT INTO users(email,firebase_uid,email_verified_at) VALUES('release-admin@example.invalid','release-admin',now()) RETURNING id")).rows[0];await query("INSERT INTO user_roles(user_id,role_id) VALUES($1,'super_operator')",[admin.id]);
 firebase.setTestTokenVerifier(async t=>{if(t!=='release5-test-hook')throw Error('invalid');return {uid:'release-admin',email:'release-admin@example.invalid',email_verified:true,exp:Math.floor(Date.now()/1000)+600};});
 await check('genuine owning auth and database RBAC gate operator then role revocation denies access',async()=>{
  const r=await request('/operator/api/dashboard',undefined,{Authorization:'Bearer release5-test-hook'});assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).scope,'nonproduction_acceptance');
  await query('DELETE FROM user_roles WHERE user_id=$1',[admin.id]);assert.equal((await request('/operator/api/dashboard',undefined,{Authorization:'Bearer release5-test-hook'})).status,403);
 });firebase.clearTestTokenVerifier();
 await check('logout clears revoked or expired cookie so switching does not trap the next guest',async()=>{await query('UPDATE nbd_ai.customer_sessions SET revoked_at=now()');const renewed=await request('/commerce/session',{consent:true},{Cookie:cookie});assert.equal(renewed.status,200);assert.notEqual(renewed.headers.get('set-cookie').split(';')[0],cookie);const r=await request('/commerce/logout',{}, {Cookie:cookie,'X-CSRF-Token':csrf});assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/Max-Age=0/);});
 await check('candidate artifacts preserve 36 canonicals JSON-LD sitemap and production configuration',async()=>{
  const {load}=require('cheerio'),base='D:/Nails By Divya/nailsbydivya/nailsbydivya-catalogue-release/catalogue/out/release-candidate';
  for(const target of ['staging','production']){const out=path.join(dir,'out',target),m=JSON.parse(fs.readFileSync(path.join(out,'candidate-manifest.json')));assert.equal(m.publicPages.length,36);assert.equal(fs.readFileSync(path.join(out,'sitemap.xml'),'utf8'),fs.readFileSync(path.join(base,'sitemap.xml'),'utf8'));for(const p of m.publicPages){const $=load(fs.readFileSync(path.join(out,p.name),'utf8'));assert.equal($('link[rel="canonical"]').attr('href'),p.canonical);assert.equal(crypto.createHash('sha256').update(JSON.stringify($('script[type="application/ld+json"]').map((_,n)=>$(n).html()).get())).digest('hex'),p.structuredHash);}
   assert.ok(!/fixture-session|simulation!==|disposable demo/.test(fs.readFileSync(path.join(out,'operator/operator.js'),'utf8')));assert.ok(!fs.existsSync(path.join(out,'boundary.js')));
  }
 });
 assert.equal((await query('SELECT count(*)::int n FROM nbd_ai.outbox')).rows[0].n,0);console.log('RELEASE5_ACCEPTANCE '+checks+' passed; external Firebase and hosted HTTPS remain untested');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{global.fetch=originalFetch;if(server)await new Promise(r=>server.close(r));await closePool();});
