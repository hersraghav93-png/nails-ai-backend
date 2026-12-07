"use strict";
const express=require("express"),crypto=require("node:crypto");
const {equal,fault}=require("../config.cjs");
const {previewHtml}=require("./preview.cjs");
function createDivv2Router({service,store,config,core,origin,opsKey,linkProofVerifier}){
  if(!service){const {Divv2Service}=require("./service.cjs");service=new Divv2Service({store,config,core,linkProofVerifier});}
  const url=new URL(origin);
  if(url.protocol!=="http:" || !["127.0.0.1","localhost","[::1]"].includes(url.hostname) || url.origin!==origin || typeof opsKey!=="string" || opsKey.length<32)throw fault("LOOPBACK_PREVIEW_REQUIRED");
  const router=express.Router();
  router.use((req,res,next)=>{
    res.set({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","X-Frame-Options":"SAMEORIGIN","Permissions-Policy":"camera=(), microphone=(), geolocation=()"});
    if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress) || req.get("host")!==url.host ||
      (req.get("origin")&&req.get("origin")!==origin) || (req.get("sec-fetch-site")&&!["same-origin","none"].includes(req.get("sec-fetch-site"))))return res.status(403).json({error:"LOCAL_PREVIEW_ONLY"});
    next();
  });
  for(const route of ["/","/embed"])router.get(route,(req,res)=>{
    const nonce=crypto.randomBytes(18).toString("base64");
    res.set("Content-Security-Policy",`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors ${origin}; form-action 'none'; base-uri 'none'`);
    res.type("html").send(previewHtml({nonce,embedded:route==="/embed"}));
  });
  router.use((req,res,next)=>{if(!equal(req.get("authorization"),"Bearer "+opsKey))return res.status(401).json({error:"PREVIEW_AUTH_REQUIRED"});next();});
  router.use(express.json({limit:"12kb",strict:true}));
  const call=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
  router.get("/config",call(async(req,res)=>res.json({routes:service.config.testBindings.filter(r=>r.channel==="website"),localPreview:true,actualMessaging:false})));
  router.post("/message",call(async(req,res)=>{exact(req.body,["route","text","requestId","consent"]);res.json(await service.message(req.body));}));
  router.post("/transcript",call(async(req,res)=>{exact(req.body,["route"]);res.json(await service.transcript(req.body.route));}));
  router.post("/handover",call(async(req,res)=>{exact(req.body,["route"]);res.json(await service.handover(req.body.route));}));
  router.post("/link",call(async(req,res)=>{exact(req.body,["routeA","routeB","proofA","proofB"]);res.json(await service.link(req.body));}));
  // Deliberately no webhook, social send, model, token or production Divv route.
  router.use((err,req,res,next)=>{if(res.headersSent)return next(err);const code=typeof err.code==="string"&&/^[A-Z_]{3,64}$/.test(err.code)?err.code:"PREVIEW_REQUEST_REJECTED";res.status(Number.isInteger(err.status)&&err.status>=400&&err.status<600?err.status:400).json({error:code});});
  return router;
}
function exact(input,keys){if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k)))throw fault("INVALID_PREVIEW_REQUEST");}
module.exports={createDivv2Router};
