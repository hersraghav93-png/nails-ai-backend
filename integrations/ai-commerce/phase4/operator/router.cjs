"use strict";
const express=require("express"),crypto=require("node:crypto");
const {requireAuth,requirePermission}=require("../../../../src/middleware/auth");
const {UUID,fail}=require("../../promotions/rules.cjs");
const {assertFixture}=require("../commerce/index.cjs");
const {createRouter:offerRouter}=require("../../phase3b/promotion-console/router.cjs");
function createOperatorRouter({pool,config,store,operator,outbound,promotions,authenticate=requireAuth,origin,frontendOrigin}){
 assertFixture(pool);
 const backend=new URL(origin),frontend=new URL(frontendOrigin||origin);
 if([backend,frontend].some(u=>u.protocol!=="http:"||!["127.0.0.1","localhost"].includes(u.hostname)||u.pathname!=="/"||u.search||u.hash))throw fail("LOOPBACK_OPERATOR_ORIGIN_REQUIRED");
 if(typeof config?.identityKey!=="string"||config.identityKey.length<32)throw fail("OPERATOR_AUDIT_KEY_REQUIRED");
 const digest=(...v)=>crypto.createHmac("sha256",config.identityKey).update(JSON.stringify(v)).digest("hex"),r=express.Router();
 r.use((req,res,next)=>{
  res.set({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"});
  if(!["127.0.0.1","::ffff:127.0.0.1","::1"].includes(req.socket.remoteAddress)||![backend.host,frontend.host].includes(req.get("host"))||(req.get("origin")&&![backend.origin,frontend.origin].includes(req.get("origin"))))return res.status(403).json({error:"LOCAL_OPERATOR_ONLY"});
  if(req.get("origin")){res.set({"Access-Control-Allow-Origin":req.get("origin"),"Access-Control-Allow-Credentials":"true",Vary:"Origin"});}
  if(req.method==="OPTIONS")return res.set({"Access-Control-Allow-Methods":"GET,POST,PUT,OPTIONS","Access-Control-Allow-Headers":"Authorization,Content-Type,Idempotency-Key"}).sendStatus(204);
  if(!["GET","HEAD"].includes(req.method)&&![backend.origin,frontend.origin].includes(req.get("origin")))return res.status(403).json({error:"OPERATOR_ORIGIN_REQUIRED"});next();
 });
 r.use(require("../../operator-api.cjs").createOperatorApi({pool,config,store,operator,outbound,promotions,authenticate,scope:"isolated_synthetic_fixture"}));return r;
}
module.exports={createOperatorRouter};
