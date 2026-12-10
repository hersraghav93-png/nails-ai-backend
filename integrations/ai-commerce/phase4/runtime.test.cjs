'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createCustomerRuntime}=require('./runtime.cjs');
const key=()=>crypto.randomBytes(32).toString('hex');
const config=()=>({mode:'dry-run',identityKey:key(),toolKey:key(),opsKey:key(),dataKey:crypto.randomBytes(32),backendOrigin:'https://nails-ai-backend.onrender.com',testBindings:[{channel:'website',accountId:'runtime-placeholder',subjectId:'runtime-placeholder'}],meta:{}});
test('HTTPS release composition refuses unapproved origin, live mode and enabled providers',async()=>{
 const pool={query:async()=>({rows:[{inference_killed:true,outbound_killed:true,marketing_killed:true}]})};
 await assert.rejects(createCustomerRuntime({pool,config:config(),origin:'http://nailsbydivya.store'}),{code:'APPROVED_HTTPS_STOREFRONT_REQUIRED'});
 await assert.rejects(createCustomerRuntime({pool,config:config(),origin:'https://evil.invalid'}),{code:'APPROVED_HTTPS_STOREFRONT_REQUIRED'});
 await assert.rejects(createCustomerRuntime({pool,config:{...config(),mode:'live'},origin:'https://nailsbydivya.store'}),{code:'LIVE_MODE_NOT_IMPLEMENTED'});
 await assert.rejects(createCustomerRuntime({pool:{query:async()=>({rows:[{inference_killed:false,outbound_killed:true,marketing_killed:true}]})},config:config(),origin:'https://nailsbydivya.store'}),{code:'REVIEW_ONLY_KILL_SWITCHES_REQUIRED'});
});
test('unmounted HTTPS customer composition has secure cookies and no admin/fixture/provider surface',async()=>{
 const pool={query:async()=>({rows:[{inference_killed:true,outbound_killed:true,marketing_killed:true}]})};const r=await createCustomerRuntime({pool,config:config(),origin:'https://nailsbydivya.store'});
 assert.match(r.sessions.cookie('test'),/; Secure$/);assert.equal(r.transport,null);assert.equal(r.inference,null);assert.equal(r.requiresSeparateMountApproval,true);
 const paths=r.router.stack.filter(s=>s.route).map(s=>s.route.path);assert.ok(!paths.some(p=>/fixture|operator|admin|meta|kill/.test(p)));assert.ok(paths.includes('/message'));
});
