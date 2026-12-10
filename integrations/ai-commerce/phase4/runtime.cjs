'use strict';
// Reviewed composition boundary for the owning HTTPS backend. This file does not
// listen, mount routes, migrate, discover credentials, schedule work, or send.
const {validate,fault}=require('../config.cjs');
async function createCustomerRuntime({pool,config,origin,verifyFirebase,resolveCustomer}={}){
 const url=new URL(origin);
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||!['nailsbydivya.store','www.nailsbydivya.store'].includes(url.hostname))throw fault('APPROVED_HTTPS_STOREFRONT_REQUIRED',403);
 validate(config);
 if(!pool||typeof pool.query!=='function')throw fault('OWNING_DATABASE_REQUIRED');
 const controls=(await pool.query('SELECT inference_killed,outbound_killed,marketing_killed FROM nbd_ai.controls WHERE id=true')).rows[0];
 if(!controls||Object.values(controls).some(v=>v!==true))throw fault('REVIEW_ONLY_KILL_SWITCHES_REQUIRED',403);
 const {Store}=require('../store.cjs'),store=new Store(pool,config);
 const {CustomerSessions}=require('./identity/sessions.cjs'),sessions=new CustomerSessions({pool,identityKey:config.identityKey,secureCookies:true,verifyFirebase,resolveCustomer});
 const {WebsiteEvents}=require('../website-events.cjs'),website=new WebsiteEvents(store,config);
 const {LifecycleBackend}=require('./lifecycle/backend.cjs'),lifecycle=new LifecycleBackend({pool,config,sessions,website});
 const {EmailMarketing}=require('../email-marketing.cjs'),marketing=new EmailMarketing(store,config);
 const {LifecycleScheduler}=require('../phase3b/lifecycle/scheduler.cjs'),scheduler=new LifecycleScheduler(store,config,{website,marketing,readAuthoritativeState:lifecycle.readAuthoritativeState});
 const router=require('./customer.cjs').createCustomerRouter({sessions,store,config,origin,lifecycle,website,scheduler});
 return {router,sessions,store,lifecycle,scheduler,transport:null,inference:null,requiresSeparateMountApproval:true};
}
module.exports={createCustomerRuntime};
