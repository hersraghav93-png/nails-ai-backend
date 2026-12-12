'use strict';
// Supervised, staging-only comparison. No saved user state, redirects of proxy
// proof, response text, headers, guest identifiers, or retries of writes.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {chromium,request} = require('D:/Nails By Divya/nailsbydivya/nailsbydivya-catalogue-release/catalogue/node_modules/playwright');
const {get} = require('C:/Users/Raghav/AppData/Local/NBD-AI-Commerce/phase5-hosted/private.cjs');
const site='https://nailsbydivya-staging.pages.dev', api='https://nailsbydivya-staging-api.onrender.com';
const rows=[];
let step='configuration';
const turns=[
  ['initial','How should I measure my nails?','en'],
  ['reuse','Press on nails ko reuse kar sakti hoon?','hinglish'],
  ['removal','How do I remove press on nails?','en'],
  ['sizing','How should I measure my nails?','en'],
  ['reuse','Press on nails ko reuse kar sakti hoon?','hinglish'],
  ['removal','How do I remove press on nails?','en'],
  ['product','WORK-002 price and availability please','en'],
  ['repeat-product','WORK-002 price and availability please','en']
];
const round=n=>+n.toFixed(2);
function record(route,index,j,elapsed,render,timing){
  const [label,,language]=turns[index];
  assert.equal(j.sendAllowed,false);
  assert.equal(j.draft?.language,language);
  assert.equal(j.draft.provider,'deterministic');
  const body=j.draft.body;
  assert.ok(body.length>20);
  if(label.endsWith('product')){
    const p=j.draft.products[0];
    assert.ok(p.unitPrice>0 && body.includes(Number(p.unitPrice).toFixed(2)));
    assert.ok(body.includes(site+'/products/')&&!body.includes('nailsbydivya.store'));
  }
  const row={route,label,language,elapsedMs:round(elapsed),bodyHash:crypto.createHash('sha256').update(body).digest('hex')};
  if(route==='browser')row.renderMs=round(render);
  else {
    const m=timing?.match(/^app;dur=([\d.]+), db;dur=([\d.]+), acquire;dur=([\d.]+), queries;desc="(\d+)"$/);
    assert.ok(m);Object.assign(row,{appMs:+m[1],sqlMs:+m[2],acquireMs:+m[3],queries:+m[4]});
  }
  rows.push(row);
}
async function browserRun(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const ctx=await browser.newContext({serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===site?r.continue():r.abort());
    const p=await ctx.newPage();
    step='staging-home';
    await p.goto(site+'/',{waitUntil:'domcontentloaded',timeout:60000});
    assert.equal(new URL(p.url()).origin,site);
    await p.locator('#nbd-divv-launcher').click();await p.locator('#nbd-divv-agree').check();
    const waitFor=name=>p.waitForResponse(r=>r.request().method()==='POST'&&r.url()===site+'/commerce/'+name,{timeout:45000});
    try {
      for(const [i,[label,text]] of turns.entries()){
        step='browser-'+label;
        const input=p.locator('#nbd-divv-input');await input.fill(text);
        const count=await p.locator('#nbd-divv-log').evaluate(el=>el.children.length);
        const pending=waitFor('message'),t=performance.now();
        await p.locator('#nbd-divv-'+(i?'send':'start')).click();
        const r=await pending,j=await r.json(),received=performance.now();
        assert.equal(r.status(),200);
        await p.waitForFunction(({count,body})=>{
          const log=document.querySelector('#nbd-divv-log');
          return [...log.children].slice(count).some(node=>node.classList.contains('nbd-turn')&&!node.classList.contains('user')&&node.textContent.includes(body));
        },{count,body:j.draft?.body},{timeout:8000,polling:10});
        record('browser',i,j,received-t,performance.now()-received);
        if(label==='product')assert.ok((await p.locator('#nbd-divv-log a[href*="/products/"]').last().evaluate(el=>el.href)).startsWith(site+'/products/'));
      }
    } finally {
      if(await p.locator('#nbd-divv-end').isEnabled()){
        const pending=waitFor('logout');await p.locator('#nbd-divv-end').click();assert.equal((await pending).status(),200);
      }
    }
  } finally {await browser.close();}
}
async function main(){
  const env=JSON.parse(get('rc1-delta'));
  assert.equal(env.NBD5_STOREFRONT_ORIGIN,site);assert.equal(env.NBD5_BACKEND_ORIGIN,api);
  assert.ok(env.NBD5_PROXY_KEY?.length>=32);
  const direct=await request.newContext({baseURL:api,extraHTTPHeaders:{Origin:site,'x-nbd-edge-key':env.NBD5_PROXY_KEY,'x-nbd-site-origin':site}});
  const timed=async(url,options)=>direct.fetch('/commerce/'+url,{...options,timeout:75000,maxRedirects:0,maxRetries:0});
  try {
    step='staging-ready';
    const t=performance.now(),ready=await timed('ready',{method:'GET'});
    const readyMs=round(performance.now()-t);assert.equal(ready.status(),200);
    await browserRun();
    step='direct-session';
    const s=await timed('session',{method:'POST',data:{consent:{support:true}}});assert.equal(s.status(),200);
    const j=await s.json();assert.ok(j.csrfToken);assert.equal(j.liveInference,false);
    const post=(name,data)=>timed(name,{method:'POST',headers:{'x-csrf-token':j.csrfToken},data});
    try {
      for(const [i,[label,text]] of turns.entries()){
        step='direct-'+label;
        const t=performance.now(),r=await post('message',{text,requestId:crypto.randomUUID()}),j=await r.json();
        assert.equal(r.status(),200);
        record('direct',i,j,performance.now()-t,null,r.headers()['server-timing']);
        assert.equal(rows.at(-1).bodyHash,rows[i].bodyHash);
      }
    } finally {
      assert.equal((await post('consent',{support:false})).status(),200);
      assert.equal((await post('logout',{})).status(),200);
    }
    console.log('STAGING_RESULT '+JSON.stringify({at:new Date().toISOString(),readyMs,rows,cleanup:'browser logout, direct withdrawal and logout 200'}));
  } finally {await direct.dispose();}
}
main().catch(e=>{console.error('Staging comparison stopped',step,e.name,e.stack?.match(/regional-staging\.cjs:(\d+)/)?.[1]);process.exitCode=1;});
