'use strict';
const express=require('express');
const {validate,equal,fault}=require('../config.cjs');
const ORIGINS=['https://nailsbydivya.store','https://nailsbydivya-staging.pages.dev'];
function settings(env){
 const origin=env.NBD5_STOREFRONT_ORIGIN,backendOrigin=env.NBD5_BACKEND_ORIGIN;
 if(!ORIGINS.includes(origin)||!['https://nails-ai-backend.onrender.com','https://nailsbydivya-staging-api.onrender.com'].includes(backendOrigin))throw fault('RELEASE_ORIGIN_CONFIGURATION_REQUIRED',503);
 if(typeof env.NBD5_PROXY_KEY!=='string'||env.NBD5_PROXY_KEY.length<32)throw fault('RELEASE_PROXY_CONFIGURATION_REQUIRED',503);
 const config=validate({mode:'dry-run',identityKey:env.NBD5_IDENTITY_KEY,toolKey:env.NBD5_CSRF_KEY,opsKey:env.NBD5_OPERATOR_KEY,dataKey:Buffer.from(env.NBD5_DATA_KEY||'','base64'),backendOrigin,testBindings:[{channel:'website',accountId:'nbd-divv2-website',subjectId:'server-scoped'}],meta:{}});
 return {origin,backendOrigin,proxyKey:env.NBD5_PROXY_KEY,config};
}
async function createRuntime({pool,config,origin,backendOrigin}){
 const {Store}=require('../store.cjs'),store=new Store(pool,config);
 const controls=(await pool.query('SELECT * FROM nbd_ai.controls WHERE id=true')).rows[0];
 if(!controls||!controls.inference_killed||!controls.outbound_killed||!controls.marketing_killed)throw fault('PROVIDER_KILL_SWITCHES_REQUIRED',503);
 const {CustomerSessions}=require('../phase4/identity/sessions.cjs'),sessions=new CustomerSessions({pool,identityKey:config.identityKey,secureCookies:true});
 const {WebsiteEvents}=require('../website-events.cjs'),website=new WebsiteEvents(store,config);
 const {LifecycleBackend}=require('../phase4/lifecycle/backend.cjs'),lifecycle=new LifecycleBackend({pool,config,sessions,website});
 // Website release does not mount lifecycle marketing capture, email, Meta or inference.
 const customer=express.Router();customer.use(express.json({limit:'12kb'}));customer.use((req,res,next)=>{const c=req.path==='/session'?req.body?.consent:req.path==='/consent'?req.body:null;if(c&&['marketing','tracking','followup'].some(k=>c[k]===true))return res.status(403).json({error:'OPTIONAL_TRACKING_NOT_ENABLED'});next();});
 customer.use(require('../phase4/customer.cjs').createCustomerRouter({sessions,store,config,origin,requestHost:new URL(backendOrigin).host,preview:false}));
 const {Outbound}=require('../outbound.cjs'),outbound=new Outbound(store,config);
 const providerKill=outbound.kill.bind(outbound);outbound.kill=async reason=>{const result=await providerKill(reason);await pool.query('UPDATE nbd_ai.website_release_controls SET website_enabled=false,version=version+1 WHERE id=true');return result;};
 const raw=new(require('../operator-phase3/service.cjs').OperatorService)(store,config,{outbound});
 const operator=require('../phase4/review.cjs').createReviewBridge({operator:raw,store,config});
 const promotions=new(require('../phase3b/promotion-console/index.cjs').PromotionConsole)({pool,identityKey:config.identityKey,allowRemoteInactiveProposals:true});
 const business=require('../operator-api.cjs').createOperatorApi({pool,config,store,operator,outbound,promotions,scope:origin.includes('staging')?'nonproduction_acceptance':'business'});
 return {customer,business,sessions,store,lifecycle};
}
function createReleaseMount({env=process.env,pool:providedPool,runtimeFactory=createRuntime}={}){
 const router=express.Router();let pending;
 if(env.NBD5_STOREFRONT_ORIGIN==='https://nailsbydivya-staging.pages.dev')router.use(require('./timing.cjs').requestTiming);
 router.use(async(req,res,next)=>{
  res.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'});
  if(env.NBD5_ENABLED!=='true')return res.status(404).json({error:'DIVV_DISABLED'});
  try{
   const s=settings(env);
   if(req.get('host')!==new URL(s.backendOrigin).host||!equal(req.get('x-nbd-edge-key'),s.proxyKey)||req.get('x-nbd-site-origin')!==s.origin)throw fault('TRUSTED_SITE_PROXY_REQUIRED',403);
   if(req.get('origin')&&req.get('origin')!==s.origin)throw fault('SITE_ORIGIN_REJECTED',403);
   if(!['GET','HEAD'].includes(req.method)&&req.get('origin')!==s.origin)throw fault('SITE_ORIGIN_REQUIRED',403);
   if(!pending){pending=(async()=>{if(!providedPool&&!env.NBD5_DATABASE_URL)throw fault('SCOPED_DATABASE_REQUIRED',503);let pool=providedPool||new(require('pg').Pool)({connectionString:env.NBD5_DATABASE_URL,max:3,connectionTimeoutMillis:5000,statement_timeout:8000});if(s.origin==='https://nailsbydivya-staging.pages.dev')pool=require('./timing.cjs').poolTiming(pool);try{return {...await runtimeFactory({...s,pool}),pool};}catch(e){if(!providedPool)await pool.end();throw e;}})();pending.catch(()=>{pending=null;});}
   const runtime=await pending;
   const state=(await runtime.pool.query('SELECT website_enabled FROM nbd_ai.website_release_controls WHERE id=true')).rows[0];
   if(req.baseUrl==='/commerce'&&!state?.website_enabled)throw fault('WEBSITE_SUPPORT_PAUSED',503);
   if(req.baseUrl==='/commerce'&&req.path==='/ready')return req.method==='GET'?res.json({ready:true}):res.sendStatus(405);
   if(req.baseUrl==='/operator/api'&&env.NBD5_OPERATOR_ENABLED!=='true')throw fault('OPERATOR_DISABLED',404);
   if(req.baseUrl==='/operator/api')return runtime.business(req,res,next);
   return runtime.customer(req,res,next);
  }catch(e){res.status(e.status||503).json({error:e.status&&e.code?e.code:'DIVV_TEMPORARILY_UNAVAILABLE'});}
 });return router;
}
module.exports={createReleaseMount,createRuntime,settings};
