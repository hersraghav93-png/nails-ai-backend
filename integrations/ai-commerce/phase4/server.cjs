'use strict';
// This composition is a disposable acceptance environment, never a deployment entrypoint.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),express=require('express');
const {once}=require('node:events');
const {verifyFixture}=require('../../../scripts/withDisposableCheckoutDb');
const {getPool}=require('../../../src/db/pool');
async function start({port=8870,backendPort=8871}={}){
 verifyFixture();const pool=getPool(),root=path.resolve(__dirname,'..');
 const schemas=['schema.sql','phase2.sql','operator-phase3/schema.sql','divv2/schema.sql','promotions.sql','phase3b/lifecycle/schema.sql','phase3b/promotion-console/schema.sql','phase4/identity/schema.sql','phase4/lifecycle/schema.sql','phase4/commerce/schema.sql','phase4/operator/schema.sql','phase4/review.sql'];
 for(const name of schemas)await pool.query(fs.readFileSync(path.join(root,name),'utf8'));
 const key=()=>crypto.randomBytes(32).toString('hex'),config={mode:'dry-run',identityKey:key(),toolKey:key(),opsKey:key(),dataKey:crypto.randomBytes(32),backendOrigin:`http://127.0.0.1:${backendPort}`,testBindings:[{channel:'website',accountId:'nbd-divv2-phase4',subjectId:'fixture-bootstrap'}],meta:{}};
 const {Store}=require('../store.cjs'),store=new Store(pool,config),{Outbound}=require('../outbound.cjs'),outbound=new Outbound(store,config);
 const {OperatorService}=require('../operator-phase3/service.cjs'),rawOperator=new OperatorService(store,config,{outbound});
 const operator=require('./review.cjs').createReviewBridge({operator:rawOperator,store,config});
 const {CustomerSessions}=require('./identity/sessions.cjs'),sessions=new CustomerSessions({pool,identityKey:config.identityKey,secureCookies:false});
 const {WebsiteEvents}=require('../website-events.cjs'),website=new WebsiteEvents(store,config);
 const {LifecycleBackend}=require('./lifecycle/backend.cjs'),lifecycle=new LifecycleBackend({pool,config,sessions,website});website.verifyEntity=lifecycle.verifyEntity;
 const {EmailMarketing}=require('../email-marketing.cjs'),marketing=new EmailMarketing(store,config);
 const {LifecycleScheduler}=require('../phase3b/lifecycle/scheduler.cjs'),scheduler=new LifecycleScheduler(store,config,{website,marketing,readAuthoritativeState:lifecycle.readAuthoritativeState});
 const {PromotionConsole}=require('../phase3b/promotion-console/index.cjs'),promotions=new PromotionConsole({pool,identityKey:config.identityKey});
 // Synthetic identity issuer exists only in this verified ephemeral database.
 // Default owning middleware still performs token verification + DB RBAC.
 const tokenMap=new Map(),firebase=require('../../../src/services/firebaseService');
 firebase.setTestTokenVerifier(async token=>{const v=tokenMap.get(token);if(!v||v.exp*1000<=Date.now())throw Error('INVALID_DISPOSABLE_TOKEN');return v;});
 const admin=(await pool.query("INSERT INTO users(email,firebase_uid,email_verified_at) VALUES('fixture-admin@example.invalid','phase4-fixture-admin',now()) RETURNING id")).rows[0];
 await pool.query("INSERT INTO user_roles(user_id,role_id) VALUES($1,'super_operator')",[admin.id]);
 const customer=(await pool.query("INSERT INTO users(email,firebase_uid,email_verified_at) VALUES('fixture-customer@example.invalid','phase4-fixture-customer',now()) RETURNING id")).rows[0];
 const app=express();app.disable('x-powered-by');
 const origin=`http://localhost:${port}`;
 app.use((req,res,next)=>{res.set({'X-Robots-Tag':'noindex, nofollow, noarchive','Cache-Control':'no-store','Referrer-Policy':'same-origin'});if(req.get('host')!==new URL(origin).host)return res.status(403).json({error:'LOCAL_FIXTURE_HOST_REQUIRED'});next();});
 app.post('/fixture-session/:kind',express.json({limit:'1kb'}),(req,res)=>{if(req.get('origin')!==origin||!['admin','customer'].includes(req.params.kind)||Object.keys(req.body||{}).length)return res.status(403).json({error:'DISPOSABLE_LOGIN_REJECTED'});const isAdmin=req.params.kind==='admin',uid='phase4-fixture-'+req.params.kind,token=crypto.randomBytes(32).toString('base64url');tokenMap.set(token,{uid,email:`fixture-${req.params.kind}@example.invalid`,email_verified:true,exp:Math.floor(Date.now()/1000)+1800});res.json({token,simulation:true,scope:'disposable_fixture_only',expiresIn:1800});});
 app.post('/fixture-control/stop',express.json({limit:'1kb'}),(req,res)=>{if(req.get('origin')!==origin||Object.keys(req.body||{}).length)return res.status(403).json({error:'LOCAL_STOP_REJECTED'});res.json({stopping:true,scope:'disposable_fixture'});setImmediate(async()=>{await close();await require('../../../src/db/pool').closePool();});});
 const {CommerceAdapter}=require('./commerce/index.cjs'),commerce=new CommerceAdapter({pool,identityKey:config.identityKey});
 const commerceRouter=require('./commerce/router.cjs').createCommerceRouter({service:commerce});
 app.use('/commerce',(req,res,next)=>{if(!['/quote','/checkout'].includes(req.path))return next();if(req.method==='POST'&&req.get('origin')!==origin)return res.status(403).json({error:'COMMERCE_ORIGIN_REQUIRED'});return commerceRouter(req,res,next);});
 const customerRouter=require('./customer.cjs').createCustomerRouter({sessions,store,config,origin,lifecycle,website,scheduler});app.use('/commerce',customerRouter);
 app.use('/operator/api',require('./operator/router.cjs').createOperatorRouter({pool,config,store,operator,outbound,promotions,origin,frontendOrigin:origin}));
 app.use('/operator',require('./operator/page.cjs').createOperatorPageRouter());
 const frontendRoot=path.resolve(__dirname,'../../../../../nailsbydivya/nailsbydivya-catalogue-release');
 app.use('/',require('./storefront/router.cjs').createStorefrontRouter({frontendRoot,fixtureOrigin:config.backendOrigin,commerceBase:'/commerce'}));
 app.use((req,res)=>res.status(404).json({error:'LOCAL_FIXTURE_ROUTE_NOT_FOUND'}));
 app.use((err,req,res,next)=>res.status(400).json({error:'LOCAL_FIXTURE_REQUEST_REJECTED'}));
 const backend=require('../../../index').listen(backendPort,'127.0.0.1');await once(backend,'listening');
 const server=app.listen(port,'127.0.0.1');try{await once(server,'listening');}catch(e){await new Promise(r=>backend.close(r));throw e;}
 let closing;const close=()=>closing||(closing=(async()=>{tokenMap.clear();firebase.clearTestTokenVerifier();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>backend.close(r))]);})());
 console.log(`PHASE4_READY ${origin}/ | ${origin}/operator/ — disposable data, deterministic replies, all sends disabled`);
 return {app,server,backend,store,sessions,lifecycle,scheduler,commerce,config,pool,origin,admin,customer,close};
}
module.exports={start};
