"use strict";
// Actual loopback browser acceptance. No request routing, page API mocks, owner
// credentials, provider sends or model calls. Requires the approved Phase 4
// server/fixture already running. Existing release Playwright is reused.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {chromium}=require("D:/Nails By Divya/nailsbydivya/nailsbydivya-catalogue-release/catalogue/node_modules/playwright");
const base="http://localhost:8870",out=path.join(__dirname,"evidence");
async function metrics(page){return page.evaluate(()=>{const n=performance.getEntriesByType('navigation')[0],r=performance.getEntriesByType('resource'),paint=performance.getEntriesByType('paint');return {navigationMs:n.duration,domContentLoadedMs:n.domContentLoadedEventEnd,loadMs:n.loadEventEnd,fcpMs:paint.find(p=>p.name==='first-contentful-paint')?.startTime||null,lcpMs:window.__nbdPerf.lcp,cls:window.__nbdPerf.cls,resources:r.length,transferBytes:r.reduce((sum,p)=>sum+p.transferSize,0),decodedBytes:r.reduce((sum,p)=>sum+p.decodedBodySize,0),widgetRequests:r.filter(p=>/\/nbd-commerce\/(widget\.(js|css))/.test(p.name)).length,width:innerWidth,documentWidth:document.documentElement.scrollWidth};});}
async function main(){fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true});const result={base,requestsMocked:0,apiRealLoopback:true,providerMessaging:false,inference:false,sourceStorefrontChanged:false,runs:[]};
  try{for(const width of [375,1440])for(const enabled of [false,true]){
    const context=await browser.newContext({viewport:{width,height:width===375?812:1000},reducedMotion:"reduce"}),page=await context.newPage();
    const cdp=await context.newCDPSession(page);await cdp.send("Network.setCacheDisabled",{cacheDisabled:true});await page.bringToFront();
    const requests=[],remote=[],consoleErrors=[];page.on("request",r=>{requests.push({url:r.url(),method:r.method()});if(!r.url().startsWith(base)&&!r.url().startsWith("data:"))remote.push(r.url());});page.on("pageerror",e=>consoleErrors.push(e.message));
    await page.addInitScript(()=>{window.__nbdPerf={lcp:0,cls:0};new PerformanceObserver(list=>{for(const e of list.getEntries())window.__nbdPerf.lcp=e.startTime;}).observe({type:'largest-contentful-paint',buffered:true});new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput)window.__nbdPerf.cls+=e.value;}).observe({type:'layout-shift',buffered:true});});
    await page.goto(base+(enabled?"/":"/?nbd_widget=off"),{waitUntil:"networkidle",timeout:30000});
    await page.screenshot({path:path.join(out,`storefront-${width}-${enabled?'after':'before'}.png`),fullPage:false,animations:"disabled"});
    await page.waitForLoadState("load",{timeout:15000});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const run={width,widgetEnabled:enabled,initial:await metrics(page)};assert.equal(run.initial.widgetRequests,0,"Widget bundle must remain lazy before intent");assert.ok(run.initial.documentWidth<=width,"No horizontal viewport overflow");assert.equal(remote.length,0,"No remote resource request may leave the loopback storefront");
    if(enabled){
      assert.equal(await page.locator("#divv-widget-modal").count(),0);assert.equal(requests.filter(r=>r.url.includes("/commerce/session")).length,0);
      const openAt=Date.now();await page.locator("#nbd-divv-launcher").click();await page.locator("#nbd-divv-panel").waitFor({state:"visible"});run.lazyOpenMs=Date.now()-openAt;
      await page.locator("#nbd-divv-start").click();assert.ok((await page.locator("#nbd-divv-status").innerText()).includes("consent"));assert.equal(requests.filter(r=>r.url.includes("/commerce/session")).length,0);
      await page.locator("#nbd-divv-agree").check();const sessionReply=page.waitForResponse(r=>r.url()===base+"/commerce/session"&&r.request().method()==="POST");await page.locator("#nbd-divv-start").click();const session=await sessionReply;assert.equal(session.status(),200);await page.waitForFunction(()=>!document.getElementById('nbd-divv-input').disabled);
      const beforeAsk=Date.now();await page.locator("#nbd-divv-input").fill("WORK-002 price and availability");const pending=page.waitForResponse(r=>r.url()===base+"/commerce/message"&&r.request().method()==="POST");await page.locator("#nbd-divv-send").click();const reply=await pending,data=await reply.json();assert.equal(reply.status(),200);assert.equal(data.sendAllowed,false);assert.ok(data.draft.body.includes("₹"));run.replyMs=Date.now()-beforeAsk;
      await page.locator("[data-nbd-product]").first().waitFor({state:"visible",timeout:10000});await page.waitForFunction(()=>{const n=document.querySelector('[data-nbd-product] img');return n?.complete&&n.naturalWidth>0;});
      run.productCard=await page.locator("[data-nbd-product]").first().evaluate(n=>({sku:n.dataset.nbdProduct,href:n.getAttribute('href'),text:n.textContent,image:n.querySelector('img').getAttribute('src'),imageLoaded:n.querySelector('img').naturalWidth>0}));assert.equal(run.productCard.sku,"WORK-002");assert.ok(/^\/products\/[a-z0-9-]+\/$/.test(run.productCard.href));
      await page.screenshot({path:path.join(out,`storefront-${width}-divv-product.png`),fullPage:false,animations:"disabled"});
      const handoverResponse=page.waitForResponse(r=>r.url()===base+"/commerce/handover");await page.locator("#nbd-divv-human").click();assert.equal((await handoverResponse).status(),200);await page.waitForFunction(()=>document.getElementById('nbd-divv-input').disabled);assert.ok((await page.locator("#nbd-divv-status").innerText()).includes("paused"));
      await page.screenshot({path:path.join(out,`storefront-${width}-divv-handover.png`),fullPage:false,animations:"disabled"});
      await page.keyboard.press("Escape");assert.equal(await page.locator("#nbd-divv-panel").isVisible(),false);assert.equal(await page.evaluate(()=>document.activeElement.id),"nbd-divv-launcher");
      await page.locator("#nbd-divv-launcher").click();const logoutResponse=page.waitForResponse(r=>r.url()===base+"/commerce/logout");await page.locator("#nbd-divv-end").click();assert.equal((await logoutResponse).status(),200);assert.equal(await page.locator(".nbd-turn").count(),0);
      run.performanceMeasures=await page.evaluate(()=>performance.getEntriesByType('measure').filter(e=>e.name.startsWith('nbd-divv')).map(e=>({name:e.name,ms:e.duration})));
      // Direct product navigation remains the genuine existing release page.
      await page.goto(base+run.productCard.href,{waitUntil:"networkidle"});assert.ok((await page.title()).includes("Classic Micro French"));assert.equal(await page.locator("#divv-widget-modal").count(),0);run.directProductNavigation=true;
    }
    run.consoleErrors=consoleErrors;run.remoteRequests=remote;assert.equal(consoleErrors.length,0,"No uncaught browser error");assert.equal(remote.length,0,"No remote API/provider resource request");result.runs.push(run);await context.close();
  }}finally{await browser.close();fs.writeFileSync(path.join(out,"browser-results.json"),JSON.stringify(result,null,2));}
  console.log(JSON.stringify(result,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
