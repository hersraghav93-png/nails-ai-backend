'use strict';
// Offline cutover rehearsal only. No resolvable replacement, credentials or deployment.
// The approved artifact is read-only. Replace the proposed host in memory only.
const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),vm=require('node:vm');
const old='nails-ai-backend.onrender.com',next='sg-rehearsal.invalid',site='https://nailsbydivya.store';
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const page=name=>read('out/production/'+name);
const after=code=>{assert.ok(code.includes(old));return code.replaceAll(old,next);};
function common(code,imports={}){
  const module={exports:{}};
  vm.runInNewContext(code,{module,URL,Buffer,require:name=>{
    assert.ok(Object.hasOwn(imports,name));return imports[name];
  }});
  return module.exports;
}
test('both production API resolvers move together, same Firebase project, no fallback to live on preview',()=>{
  const before=common(page('firebase-config.js')),fresh=common(after(page('firebase-config.js')));
  const accounts=common(after(page('account-api.js')));
  for(const host of ['nailsbydivya.store','www.nailsbydivya.store']){
    assert.equal(before.resolveApiUrl(host),'https://'+old);
    assert.equal(fresh.resolveApiUrl(host),'https://'+next);
    assert.equal(accounts.resolveBackendApiUrl(host),'https://'+next);
    assert.equal(JSON.stringify(fresh.resolveFirebaseConfig(host)),JSON.stringify(before.resolveFirebaseConfig(host)));
  }
  assert.throws(()=>accounts.resolveBackendApiUrl('preview.invalid'));assert.equal(fresh.resolveFirebaseConfig('preview.invalid'),null);
});
test('production artifact preview guard must block both the active and rollback backend',async()=>{
  const guard=page('release-guard.js').replace("live='"+old+"'","live=new Set(['"+old+"','"+next+"'])")
    .replace("url.hostname===live","live.has(url.hostname)")
    .replace("new URL(url,document.baseURI).hostname===live","live.has(new URL(url,document.baseURI).hostname)");
  const location=new URL('https://review.invalid/');let calls=0;
  const window={NBD_RELEASE:{production:true},fetch:()=>{calls++;}},navigator={sendBeacon:()=>{calls++;}};
  vm.runInNewContext(guard,{window,location,URL,navigator,document:{baseURI:location.href,addEventListener(){}}});
  for(const host of [old,next]){
    await assert.rejects(window.fetch('https://'+host+'/api/cart'),/disabled/);
    assert.equal(navigator.sendBeacon('https://'+host+'/api/analytics'),false);
  }
  assert.equal(calls,0);
});
test('the two backend pins reject a binding-only switch and accept only the rehearsed origin pair',()=>{
  const env={NBD5_STOREFRONT_ORIGIN:site,NBD5_BACKEND_ORIGIN:'https://'+next,NBD5_PROXY_KEY:'p'.repeat(50),
    NBD5_CSRF_KEY:'c'.repeat(50),NBD5_IDENTITY_KEY:'i'.repeat(50),NBD5_OPERATOR_KEY:'o'.repeat(50),
    NBD5_DATA_KEY:Buffer.alloc(32,7).toString('base64')};
  const {settings}=require('./mount.cjs');
  assert.throws(()=>settings(env),/RELEASE_ORIGIN/);
  const config=common(after(read('../config.cjs')),{'node:crypto':require('node:crypto')});
  const switched=common(after(read('mount.cjs')),{'../config.cjs':config,express:{}});
  assert.equal(switched.settings(env).config.backendOrigin,'https://'+next);
  for(const bad of [old,'untrusted.invalid',next+'.other.invalid'])
    assert.throws(()=>switched.settings({...env,NBD5_BACKEND_ORIGIN:'https://'+bad}),/RELEASE_ORIGIN/);
});
test('rehearsed Pages proxy routes the selected host, preserves checkout proof and support shutdown',async()=>{
  const sent=[];
  const gateway=code=>vm.runInNewContext(code.replace('export default {async fetch','const worker={async fetch')+'\nworker;',
    {URL,Request,Response,Headers,AbortSignal,fetch:async(url,options)=>{sent.push({url,options});return new Response('{}');}});
  const source=page('_worker.js'),previous=gateway(source),fresh=gateway(after(source));
  const env={NBD5_ENABLED:'true',NBD5_STOREFRONT_ORIGIN:site,NBD5_BACKEND_ORIGIN:'https://'+next,NBD5_PROXY_KEY:'p'.repeat(50)};
  const post=path=>new Request(site+path,{method:'POST',headers:{Origin:site,'Content-Type':'application/json',
    'x-cart-session':'guest-fixture','x-checkout-key':'checkout-fixture','idempotency-key':'request-fixture'},body:'{}'});
  assert.equal((await previous.fetch(post('/commerce/session'),env)).status,503);
  assert.equal((await fresh.fetch(post('/commerce/session'),{...env,NBD5_BACKEND_ORIGIN:'https://'+old})).status,503);
  assert.equal((await fresh.fetch(post('/api/webhooks/whatsapp'),env)).status,404);
  assert.equal(sent.length,0);
  for(const route of ['/commerce/message','/operator/api/session','/api/orders','/api/cart/items','/api/bookings']){
    const r=await fresh.fetch(post(route),env);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
    const {url,options}=sent.at(-1);assert.equal(url,'https://'+next+route);assert.equal(options.redirect,'error');
    assert.equal(options.headers.get('x-cart-session'),'guest-fixture');assert.equal(options.headers.get('x-checkout-key'),'checkout-fixture');
    assert.equal(options.headers.get('idempotency-key'),'request-fixture');
  }
  assert.equal((await fresh.fetch(post('/commerce/message'),{...env,NBD5_ENABLED:'false'})).status,404);
  assert.equal((await fresh.fetch(post('/api/cart/items'),{...env,NBD5_ENABLED:'false'})).status,200);
  assert.equal((await previous.fetch(post('/commerce/message'),{...env,NBD5_BACKEND_ORIGIN:'https://'+old})).status,200);
  assert.equal(sent.at(-1).url,'https://'+old+'/commerce/message');
});
