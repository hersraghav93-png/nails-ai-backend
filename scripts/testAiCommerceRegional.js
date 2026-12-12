'use strict';
// Disposable PostgreSQL only. The network model adds a fixed delay to each
// awaited pg exchange in the scoped pool, never to the storefront or HTTP.
require('./withDisposableCheckoutDb').verifyFixture();
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {once} = require('node:events');
const express = require('express');
const {query,closePool} = require('../src/db/pool');
const localFetch = require('./release5HttpFixture.cjs').fetch;
const dir = path.resolve(__dirname,'../integrations/ai-commerce/phase5');
const {createReleaseMount} = require(path.join(dir,'mount.cjs'));
const site='https://nailsbydivya-staging.pages.dev', host='nailsbydivya-staging-api.onrender.com';
const key=()=>crypto.randomBytes(32).toString('hex');
const env={NBD5_ENABLED:'true',NBD5_OPERATOR_ENABLED:'false',NBD5_STOREFRONT_ORIGIN:site,NBD5_BACKEND_ORIGIN:'https://'+host,NBD5_PROXY_KEY:key(),NBD5_IDENTITY_KEY:key(),NBD5_CSRF_KEY:key(),NBD5_OPERATOR_KEY:key(),NBD5_DATA_KEY:crypto.randomBytes(32).toString('base64')};
const db = new (require('pg').Pool)({max:3,options:'-c role=nbd_divv2_runtime'});
let server, extraMs=0, exchanges=0,lockedRead;
function wrap(obj) {
  return new Proxy(obj,{get(t,k){
    if(k==='connect')return async()=>wrap(await t.connect());
    if(k==='query')return async(...args)=>{
      if(/^SELECT c\.id,c\.state/.test(args[0])&&args[0].includes('AS consent_recorded'))lockedRead=args;
      exchanges++; const result=await t.query(...args); if(extraMs)await delay(extraMs); return result;
    };
    const v=Reflect.get(t,k);return typeof v==='function'?v.bind(t):v;
  }});
}
async function main(){
  for(const file of ['010_nbd_divv2_release.sql','011_scoped_runtime.sql']){
    await query(fs.readFileSync(path.join(dir,'migrations',file),'utf8'));
  }
  await query('UPDATE nbd_ai.website_release_controls SET website_enabled=true');
  assert.equal((await db.query('SELECT current_user AS role')).rows[0].role,'nbd_divv2_runtime');
  await assert.rejects(db.query('UPDATE products SET base_price=base_price WHERE false'),{code:'42501'});
  const app=express(); app.use('/commerce',createReleaseMount({env,pool:wrap(db)}));
  server=app.listen(0,'127.0.0.1'); await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/commerce/';
  const request=(route,data,extra={})=>localFetch(base+route,{method:'POST',headers:{Host:host,Origin:site,'Content-Type':'application/json','X-NBD-Edge-Key':env.NBD5_PROXY_KEY,'X-NBD-Site-Origin':site,...extra},body:JSON.stringify(data)});
  const results=[];
  for (const lag of [0,180]) {
    const session=await request('session',{consent:{support:true}});
    assert.equal(session.status,200);
    const headers={Cookie:session.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':(await session.json()).csrfToken};
    const messages=[
      ['sizing','How should I measure my nails?', 'en'],
      ['reuse','Press on nails ko reuse kar sakti hoon?', 'hinglish'],
      ['removal','How do I remove press on nails?', 'en'],
      ['sizing','How should I measure my nails?', 'en']
    ];
    for(const [index,[label,text,language]] of messages.entries()){
      extraMs=lag;exchanges=0;
      const start=performance.now(), r=await request('message',{text,requestId:crypto.randomUUID()},headers), j=await r.json();
      const elapsed=performance.now()-start;
      assert.equal(r.status,200);assert.equal(j.draft.language,language);assert.equal(j.sendAllowed,false);
      const timings=r.headers.get('server-timing');
      assert.equal(Number(timings.match(/queries;desc="(\d+)"/)[1]),exchanges);
      assert.equal(exchanges,index===0?22:21,'scoped message round-trip budget changed');
      results.push({addedRttMs:lag,turn:index+1,label,language,queries:exchanges,elapsedMs:+elapsed.toFixed(2),appMs:+timings.match(/app;dur=([\d.]+)/)[1],sqlMs:+timings.match(/db;dur=([\d.]+)/)[1],bodyHash:crypto.createHash('sha256').update(j.draft.body).digest('hex')});
    }
    extraMs=0;
    // Out of band, inspect the actual locked read against this warm fixture.
    if(lag===0){
      assert.ok(lockedRead);
      const explain=await db.query('EXPLAIN (ANALYZE, FORMAT JSON) '+lockedRead[0],lockedRead[1]);
      const visit=node=>[node,...(node.Plans||[]).flatMap(visit)];
      const scans=visit(explain.rows[0]['QUERY PLAN'][0].Plan).filter(n=>n['Relation Name']==='consent_events');
      assert.ok(scans.length>0);assert.ok(scans.every(n=>n['Actual Loops']===0));
      console.log('PASS scoped warm consent-history scan loops = 0');
    }
    assert.equal((await request('consent',{support:false},headers)).status,200);
  }
  console.log('REGIONAL_RESULT '+JSON.stringify(results));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{if(server)await new Promise(done=>server.close(done));await db.end();await closePool();});
