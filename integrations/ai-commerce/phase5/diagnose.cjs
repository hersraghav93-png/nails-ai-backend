'use strict';
// Supervised, low-volume diagnostic. Secrets stay in the existing DPAPI store.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const privateFile='C:/Users/Raghav/AppData/Local/NBD-AI-Commerce/phase5-hosted/private.cjs';
const {get}=require(privateFile),{chromium}=require('D:/Nails By Divya/nailsbydivya/nailsbydivya-catalogue-release/catalogue/node_modules/playwright');
const label=process.argv[2];assert(/^[a-z-]+$/.test(label));
const output=path.join(__dirname,'evidence/postlaunch');fs.mkdirSync(output,{recursive:true});
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true}),rows=[];try{
for(const kind of (label==='baseline'?['production','staging']:['staging'])){
const env=JSON.parse(get(kind==='production'?'production-rc2-delta':'rc1-delta')),site=env.NBD5_STOREFRONT_ORIGIN,api=env.NBD5_BACKEND_ORIGIN;
assert(site===(kind==='production'?'https://nailsbydivya.store':'https://nailsbydivya-staging.pages.dev'));
for(const [origin,proof] of [[site,false],[api,true]]){const t=performance.now(),r=await fetch(origin+'/commerce/ready',{headers:proof?{'x-nbd-edge-key':env.NBD5_PROXY_KEY,'x-nbd-site-origin':site}:{},signal:AbortSignal.timeout(60000)});await r.text();rows.push({kind,route:proof?'direct-ready':'edge-ready',status:r.status,ms:performance.now()-t,timing:r.headers.get('server-timing')});}
const ctx=await browser.newContext(),p=await ctx.newPage();await p.goto(site+'/',{waitUntil:'domcontentloaded',timeout:60000});await p.locator('#nbd-divv-launcher').click();await p.locator('#nbd-divv-agree').check();
for(const [i,text] of ['How should I measure my nails?','Press on nails ko reuse kar sakti hoon?','WORK-002 price and availability please'].entries()){
await p.locator('#nbd-divv-input').fill(text);const pending=p.waitForResponse(r=>r.url()===site+'/commerce/message',{timeout:90000});const start=performance.now();await p.locator('#nbd-divv-'+(i?'send':'start')).click();const r=await pending,j=await r.json();const received=performance.now();await p.waitForFunction(body=>document.querySelector('#nbd-divv-log').textContent.includes(body),j.draft?.body,{timeout:10000});rows.push({kind,route:'message',sample:i,status:r.status(),ms:received-start,renderMs:performance.now()-received,language:j.draft?.language,body:j.draft?.body,timing:r.headers()['server-timing']});}
// Withdraw only this diagnostic session's support consent, through the normal UI.
await p.locator('#nbd-divv-end').click();await ctx.close();
if(kind==='staging'&&label!=='baseline'){
 const direct=await browser.newContext({baseURL:api,extraHTTPHeaders:{Origin:site,'x-nbd-edge-key':env.NBD5_PROXY_KEY,'x-nbd-site-origin':site}}),request=direct.request;
 const s=await request.post('/commerce/session',{data:{consent:{support:true}}}),j=await s.json();assert.equal(s.status(),200);
 for(const text of ['How should I measure my nails?','WORK-002 price and availability please']){const t=performance.now(),r=await request.post('/commerce/message',{headers:{'x-csrf-token':j.csrfToken},data:{text,requestId:crypto.randomUUID()}});const body=await r.json();rows.push({kind,route:'direct-message',status:r.status(),ms:performance.now()-t,timing:r.headers()['server-timing'],language:body.draft?.language});assert.equal(r.status(),200);}
 await request.post('/commerce/consent',{headers:{'x-csrf-token':j.csrfToken},data:{support:false}});await direct.close();
}
} }finally{await browser.close();fs.writeFileSync(path.join(output,label+'.json'),JSON.stringify(rows,null,2));console.log(JSON.stringify(rows));}})().catch(e=>{console.log('Diagnostic stopped',e.name);process.exitCode=1});
