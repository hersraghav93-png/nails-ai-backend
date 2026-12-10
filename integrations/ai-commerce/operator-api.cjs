"use strict";
const express=require("express"),crypto=require("node:crypto");
const {requireAuth,requirePermission}=require("../../src/middleware/auth");
const {UUID,fail}=require("./promotions/rules.cjs");
const {createRouter:offerRouter}=require("./phase3b/promotion-console/router.cjs");
function createOperatorApi({pool,config,store,operator,outbound,promotions,authenticate=requireAuth,scope="business"}){
 const digest=(...v)=>crypto.createHmac("sha256",config.identityKey).update(JSON.stringify(v)).digest("hex"),r=express.Router();
 r.use(authenticate);
 r.use(async(req,res,next)=>{try{
  if(!UUID.test(req.user?.id||""))throw fail("AUTH_REQUIRED",401);
  const row=(await pool.query("SELECT id,is_active FROM users WHERE id=$1",[req.user.id])).rows[0];if(!row?.is_active)throw fail("ACCOUNT_SUSPENDED",403);
  const roles=(await pool.query("SELECT role_id FROM user_roles WHERE user_id=$1 ORDER BY role_id",[row.id])).rows.map(x=>x.role_id);
  const permissions=(await pool.query("SELECT DISTINCT rp.permission_id FROM user_roles ur JOIN role_permissions rp ON rp.role_id=ur.role_id WHERE ur.user_id=$1 ORDER BY rp.permission_id",[row.id])).rows.map(x=>x.permission_id);
  req.user={id:row.id,is_active:true,roles,permissions};next();
 }catch(e){next(e);}});
 r.use(express.json({limit:"32kb",strict:true}));
 const call=(action,fn)=>async(req,res,next)=>{
  const id=crypto.randomUUID();try{
   await pool.query("INSERT INTO nbd_operator4.audit(id,actor_digest,action,target_digest)VALUES($1,$2,$3,$4)",[id,digest("admin",req.user.id),action,req.params.id?digest("target",req.params.id):null]);
   const value=await fn(req);await pool.query("UPDATE nbd_operator4.audit SET status='complete',completed_at=now() WHERE id=$1",[id]);res.json(value);
  }catch(e){await pool.query("UPDATE nbd_operator4.audit SET status='failed',completed_at=now() WHERE id=$1",[id]).catch(()=>{});next(e);}
 };
 r.get("/session",requirePermission("orders:read"),call("SESSION",async req=>({authenticated:true,roles:req.user.roles,permissions:req.user.permissions,scope:scope,adminIdentitySource:"verified_backend_authentication",opsBearerIsAdmin:false,sendAllowed:false})));
 r.get("/dashboard",requirePermission("orders:read"),call("DASHBOARD",async()=>{
  const totals=(await pool.query(`SELECT (SELECT count(*) FROM nbd_ai.conversations)::int AS conversations,(SELECT count(*) FROM nbd_ai.inbox)::int AS enquiries,
   (SELECT count(*) FROM nbd_ai.inbox WHERE status='dead')::int AS failed_events,(SELECT count(*) FROM nbd_ai.operator_reviews WHERE status='pending')::int AS pending_reviews,
   (SELECT count(*) FROM orders)::int AS orders,(SELECT count(*) FROM nbd_ai.outbox WHERE status IN ('unknown','failed'))::int AS uncertain_or_failed_deliveries`)).rows[0];
  if(scope==="isolated_synthetic_fixture")totals.synthetic_orders=totals.orders;
  const staging=typeof operator.stagingMetrics==="function"?await operator.stagingMetrics():null;if(staging)totals.pending_reviews+=staging.pendingReviews;
  return {scope:scope,metrics:totals,coreStaging:staging,labels:{conversations:"Isolated conversations",enquiries:"Isolated enquiries",orders:"Orders",uncertain_or_failed_deliveries:"Isolated failed or uncertain deliveries"},
   controls:(await pool.query("SELECT inference_killed,outbound_killed,marketing_killed FROM nbd_ai.controls WHERE id=true")).rows[0],liveMessaging:"disabled",paidInference:"disabled",sendAllowed:false};
 }));
 r.get("/inbox",requirePermission("orders:read"),call("INBOX",async()=>({scope:scope,...(await operator.overview()),sendAllowed:false})));
 r.get("/review/:id",requirePermission("orders:read"),call("REVIEW",req=>operator.review(req.params.id)));
 r.post("/draft/:id",requirePermission("orders:update_status"),call("PREPARE_DRAFT",req=>operator.buildDraft(req.params.id)));
 r.post("/approve/:id",requirePermission("orders:update_status"),call("APPROVE_REVIEW_ONLY",req=>{
  if(!req.body||Object.keys(req.body).some(k=>!["digest","evidence"].includes(k)))throw fail("INVALID_REVIEW_REQUEST");return operator.approveDraft(req.params.id,req.body.digest,req.body.evidence);
 }));
 r.post("/control/:id",requirePermission("orders:update_status"),call("CONVERSATION_CONTROL",req=>{
  if(!req.body||Object.keys(req.body).some(k=>!["action","evidence"].includes(k)))throw fail("INVALID_CONTROL_REQUEST");return store.control(req.params.id,req.body.action,req.body.evidence);
 }));
 r.get("/deliveries",requirePermission("orders:read"),call("DELIVERIES",async()=>({scope:scope,deliveries:(await operator.overview()).deliveries,sendAllowed:false})));
 r.get("/automations",requirePermission("orders:read"),call("AUTOMATIONS",async()=>({scope:scope,controls:(await pool.query("SELECT killed,version FROM nbd_ai.lifecycle_controls WHERE id=true")).rows[0],jobs:(await pool.query("SELECT id,kind,status,reason,attempts,available_at,expires_at FROM nbd_ai.lifecycle_jobs ORDER BY created_at DESC LIMIT 100")).rows,reviewOnly:true,sendAllowed:false})));
 r.post("/kill",requirePermission("config:edit"),call("KILL_AUTOMATION",req=>{
  if(!req.body||Object.keys(req.body).some(k=>k!=="reason"))throw fail("INVALID_KILL_REQUEST");return outbound.kill(req.body.reason);
 }));
 r.get("/audit",requirePermission("audit:view"),call("AUDIT_REVIEW",async()=>({events:(await pool.query("SELECT id,action,status,created_at,completed_at FROM nbd_operator4.audit ORDER BY created_at DESC LIMIT 100")).rows})));
 if(promotions)r.use("/offers",requirePermission("discounts:manage"),offerRouter({console:promotions,resolveProof:req=>promotions.issueProof({userId:req.user.id,sessionId:digest("authenticated_request",req.user.id,crypto.randomUUID())})}));
 r.use((req,res)=>res.status(404).json({error:"OPERATOR_ROUTE_NOT_AVAILABLE"}));
 r.use((e,req,res,next)=>{const known=/^[A-Z_]{3,80}$/.test(e.code||"");res.status(e.type==="entity.too.large"?413:e.statusCode||e.status||400).json({error:known?e.code:e.type==="entity.too.large"?"PAYLOAD_TOO_LARGE":"OPERATOR_REQUEST_REJECTED"});});return r;
}
module.exports={createOperatorApi};
