"use strict";
const express=require("express"),crypto=require("node:crypto");
const {equal,fault}=require("../config.cjs");
function mountOperatorRouter({service,opsKey,origin}) {
  const expected=new URL(origin);
  if (expected.protocol!=="http:" || !["127.0.0.1","localhost","[::1]"].includes(expected.hostname) || expected.origin!==origin || typeof opsKey!=="string" || opsKey.length<32) throw fault("LOOPBACK_OPERATOR_ORIGIN_REQUIRED");
  const router=express.Router();
  router.use((req,res,next)=>{
    res.set({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY"});
    if (!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress) || req.get("host")!==expected.host ||
        (req.get("origin") && req.get("origin")!==expected.origin) || (req.get("sec-fetch-site") && !["same-origin","none"].includes(req.get("sec-fetch-site")))) return res.status(403).json({error:"LOCAL_OPERATOR_ONLY"});
    next();
  });
  router.get("/",(req,res)=>{ const nonce=crypto.randomBytes(18).toString("base64"); res.set("Content-Security-Policy",`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'`);res.type("html").send(page(nonce)); });
  router.use((req,res,next)=>{
    if (!equal(req.get("authorization"),"Bearer "+opsKey)) return res.status(401).json({error:"OPERATOR_AUTH_REQUIRED"});
    next();
  });
  router.use(express.json({limit:"8kb",strict:true}));
  const call=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
  router.get("/overview",call(async(req,res)=>res.json(await service.overview())));
  router.get("/review/:id",call(async(req,res)=>res.json(await service.review(req.params.id))));
  router.post("/draft/:id",call(async(req,res)=>res.json(await service.buildDraft(req.params.id))));
  router.post("/approve/:id",call(async(req,res)=>res.json(await service.approveDraft(req.params.id,req.body.digest,req.body.evidence))));
  router.post("/control/:id",call(async(req,res)=>res.json(await service.store.control(req.params.id,req.body.action,req.body.evidence))));
  router.post("/kill",call(async(req,res)=>res.json(await service.outbound.kill(req.body.reason))));
  // No dispatch, activation, key provisioning, filesystem, database or model endpoint.
  router.use((err,req,res,next)=>{ if(res.headersSent)return next(err); const code=typeof err.code==="string" && /^[A-Z_]{3,80}$/.test(err.code)?err.code:"OPERATOR_REQUEST_REJECTED";res.status(err.status||400).json({error:code}); });
  return router;
}
function page(nonce){return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NBD local test review</title>
<style nonce="${nonce}">body{font:16px system-ui;max-width:980px;margin:32px auto;padding:0 20px;color:#29222a;background:#faf8fa}button,input{font:inherit;padding:9px;margin:4px}button{cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:white;border:1px solid #ddd;padding:16px}li{margin:12px 0}label{display:block}small{display:block;color:#635866}</style>
<h1>NBD local test review</h1><p>Review enquiries and deterministic drafts. Draft approval does not send a message. Sending requires a separate concrete owner approval outside this page.</p>
<label>Local operator access key <input id="key" type="password" autocomplete="off"></label><small>Kept in this page's memory only. Never put keys in a URL or a message.</small>
<button id="load">Load queue</button><button id="kill">Pause all automation</button><p id="notice" role="status"></p><div id="queue"></div><pre id="details">Select an enquiry to review.</pre><div id="actions"></div>
<script nonce="${nonce}">
'use strict';const $=id=>document.getElementById(id);let chosen;
const base=location.pathname.replace(/\\/$/,'');
async function api(route,body){const r=await fetch(base+route,{method:body?'POST':'GET',cache:'no-store',headers:{Authorization:'Bearer '+$('key').value,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error||'Request rejected');return d;}
async function action(fn){try{$('notice').textContent='Working…';await fn();$('notice').textContent='Saved locally. No message sent.';}catch(e){$('notice').textContent=e.message;}}
function button(label,fn){const b=document.createElement('button');b.textContent=label;b.onclick=()=>action(fn);$('actions').append(b);}
async function view(id){chosen=await api('/review/'+id);$('details').textContent=JSON.stringify(chosen,null,2);$('actions').replaceChildren();button('Prepare review-only draft',async()=>{await api('/draft/'+id,{});await view(id);});
button('Approve this draft for staging',async()=>{if(!chosen.digest)throw Error('Prepare a draft first');const evidence=prompt('Record what you checked (no secrets):');if(evidence)await api('/approve/'+id,{digest:chosen.digest,evidence});await view(id);});
for(const [label,control] of [['Pause for human','takeover'],['Record explicit support consent','support_grant'],['Revoke support consent','support_revoke'],['Resume after review','resume']])button(label,async()=>{const evidence=prompt('Record consent or review evidence (no secrets):');if(evidence)await api('/control/'+chosen.conversationId,{action:control,evidence});await view(id);});}
$('load').onclick=()=>action(async()=>{const d=await api('/overview');$('queue').replaceChildren();const p=document.createElement('pre');p.textContent=JSON.stringify({controls:d.controls,deliveries:d.deliveries,recentAudit:d.recentAudit},null,2);$('queue').append(p);const list=document.createElement('ul');for(const e of d.inbox){const li=document.createElement('li'),b=document.createElement('button');b.textContent=e.kind+' · '+e.status+' · '+(e.review_status||'unprepared')+' · '+e.id.slice(0,12);b.onclick=()=>action(()=>view(e.id));li.append(b);list.append(li);}$('queue').append(list);});
$('kill').onclick=()=>action(async()=>{const reason=prompt('Reason for pausing all automation (no secrets):');if(reason)await api('/kill',{reason});});
</script></html>`;}
module.exports={mountOperatorRouter};
