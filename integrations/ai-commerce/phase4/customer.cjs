'use strict';
const express=require('express'),crypto=require('node:crypto');
const {fault,equal}=require('../config.cjs');
const {Divv2Service}=require('../divv2/service.cjs');
const {ConversationIntelligence}=require('./conversation.cjs');
const {PublicFacts}=require('../phase3b/intelligence.cjs');
const {classify}=require('../operator-phase3/fallback.cjs');
function createCustomerRouter({sessions,store,config,origin,lifecycle,website,scheduler,requestHost=new URL(origin).host,preview=true}){
 const router=express.Router(),facts=new PublicFacts(config);
 const csrf=cookie=>crypto.createHmac('sha256',config.toolKey).update('customer-csrf\x1f'+(sessions.token(cookie)||'')).digest('hex');
 const trusted=s=>({channel:'website',accountId:'nbd-divv2-phase4',subjectId:crypto.createHmac('sha256',config.identityKey).update('session-conversation\x1f'+s.sessionId).digest('hex')});
 function service(s){const route=trusted(s),local={...config,testBindings:[route]};let divv;const core=new ConversationIntelligence(local,{facts,history:async()=> (await divv.transcript(route)).messages});divv=new Divv2Service({store,config:local,core});return {divv,route};}
 router.use((req,res,next)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});if(req.get('host')!==requestHost)return next(fault('CUSTOMER_HOST_REJECTED',403));if(req.get('origin')&&req.get('origin')!==origin)return next(fault('CUSTOMER_ORIGIN_REJECTED',403));if(req.method!=='GET'&&req.get('origin')!==origin)return next(fault('CUSTOMER_ORIGIN_REQUIRED',403));next();});
 router.use(express.json({limit:'12kb',strict:true}));
 const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
 router.post('/logout',asyncRoute(async(req,res)=>{if(!equal(req.get('x-csrf-token'),csrf(req.get('cookie'))))throw fault('CUSTOMER_CSRF_REQUIRED',403);try{const s=await sessions.validate(req.get('cookie'));const {divv,route}=service(s);await divv.handover(route);}catch(e){if(e.status!==401&&e.status!==403)throw e;}const result=await sessions.revoke(req.get('cookie'));res.set('Set-Cookie',result.setCookie).json(result.publicSession);}));
 router.post('/session',asyncRoute(async(req,res)=>{let body=req.body;if(body?.consent===true)body={consent:{support:true}};const result=await sessions.session({authorization:req.get('authorization'),cookie:req.get('cookie')},body);if(result.setCookie)res.set('Set-Cookie',result.setCookie);const cookie=result.setCookie||req.get('cookie');if(result.publicSession.authenticated&&lifecycle)await lifecycle.syncWebsiteConsent(cookie);res.json({...result.publicSession,publicSession:result.publicSession,csrfToken:csrf(cookie),provider:'deterministic',liveInference:false});}));
 router.use((req,res,next)=>Promise.resolve().then(async()=>{if(req.method!=='GET'&&!equal(req.get('x-csrf-token'),csrf(req.get('cookie'))))throw fault('CUSTOMER_CSRF_REQUIRED',403);req.customerSession=await sessions.validate(req.get('cookie'));next();}).catch(next));
 router.get('/history',asyncRoute(async(req,res)=>{const {divv,route}=service(req.customerSession);res.json(await divv.transcript(route));}));
 router.post('/message',asyncRoute(async(req,res)=>{
  if(!req.body||Object.keys(req.body).some(k=>!['text','requestId'].includes(k))||typeof req.body.text!=='string'||!req.body.text.trim()||req.body.text.length>4000||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(req.body.requestId||''))throw fault('CUSTOMER_MESSAGE_REJECTED');
  const intent=classify(req.body.text).intent,control=['stop','human'].includes(intent);
  // Opt-out/human controls cannot be lost to a normal-chat rate or consent cap.
  const scope=control?await sessions.validate(req.get('cookie')):await sessions.scope(req.get('cookie'),'chat'),{divv,route}=service(scope);
  const result=intent==='human'?{...await divv.handover(route),state:'human'}:await divv.message({route,...req.body,consent:true});
  const current=await sessions.validate(req.get('cookie'));if(current.sessionId!==scope.sessionId||current.version!==scope.version||(!control&&!current.consent.support))throw fault('CUSTOMER_SESSION_CHANGED',409);
  if(result.state==='blocked'){
   await sessions.consent(req.get('cookie'),{support:false,marketing:false,followup:false,tracking:false});
   if(current.verified&&lifecycle)await lifecycle.syncWebsiteConsent(req.get('cookie'));
  }
  if(result.paused&&current.verified&&lifecycle)await lifecycle.pause(req.get('cookie'));
  res.json({...result,provider:'deterministic',...(result.paused?{message:result.state==='blocked'?'Automated assistance is paused. Your opt-out has been recorded.':(preview?'Automated assistance is paused for Divya’s team to review. This local preview cannot notify the team or promise a response time.':'Your conversation is paused for Divya’s team to review. A response time is not guaranteed.')}:{})});
 }));
 router.post('/handover',asyncRoute(async(req,res)=>{if(Object.keys(req.body||{}).length)throw fault('CUSTOMER_HANDOVER_REJECTED');const {divv,route}=service(req.customerSession);if(req.customerSession.verified&&lifecycle)await lifecycle.pause(req.get('cookie'));res.json({...await divv.handover(route),message:preview?'This conversation is paused for human review. This local preview cannot notify Divya’s team.':'Your conversation is paused for Divya’s team to review. For urgent help, use the contact options on the website.'});}));
 router.post('/consent',asyncRoute(async(req,res)=>{const result=await sessions.consent(req.get('cookie'),req.body);if(req.body.support===false){const {divv,route}=service(req.customerSession);await divv.handover(route);}if(req.customerSession.verified&&lifecycle)await lifecycle.syncWebsiteConsent(req.get('cookie'));res.json(result.publicSession);}));
 if(lifecycle){
  router.get('/saved',asyncRoute(async(req,res)=>res.json(await lifecycle.saved(req.get('cookie')))));
  router.post('/saved',asyncRoute(async(req,res)=>res.json(await lifecycle.saveProduct(req.get('cookie'),req.body))));
  router.post('/followups',asyncRoute(async(req,res)=>res.json(await lifecycle.requestFollowup(req.get('cookie'),req.body))));
  router.post('/followups/:id/withdraw',asyncRoute(async(req,res)=>res.json(await lifecycle.withdrawFollowup(req.get('cookie'),req.params.id))));
  if(website&&scheduler)router.post('/events',asyncRoute(async(req,res)=>{
   const body=req.body;
   if(!body||Object.keys(body).some(k=>!['id','type','entity'].includes(k))||!['cart_updated','checkout_started'].includes(body.type)||
      typeof body.id!=='string'||!/^[\w-]{8,128}$/.test(body.id)||typeof body.entity!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.entity))throw fault('CUSTOMER_EVENT_REJECTED');
   const c=await sessions.scope(req.get('cookie'),'events');
   const cart=(await lifecycle.pool.query('SELECT id FROM carts WHERE id=$1 AND user_id=$2 AND expires_at>now()',[body.entity,c.customerId])).rows[0];
   if(!cart)throw fault('ENTITY_OWNERSHIP_REQUIRED',403);
   const skus=(await lifecycle.pool.query(`SELECT DISTINCT p.sku FROM cart_items ci JOIN products p ON p.id=ci.product_id WHERE ci.cart_id=$1 ORDER BY p.sku LIMIT 20`,[cart.id])).rows.map(p=>p.sku);
   const session=await lifecycle.syncWebsiteConsent(req.get('cookie'));
   const result=await website.record(session.token,{...body,skus},{source:'browser',verifyEntity:lifecycle.verifyEntity});
   await scheduler.discover();res.json({...result,sendAllowed:false});
  }));
 }
 router.use((err,req,res,next)=>res.status(err.status||((err.type==='entity.too.large')?413:400)).json({error:err.code||'CUSTOMER_REQUEST_REJECTED'}));
 return router;
}
module.exports={createCustomerRouter};
