'use strict';
// Negative tests take the real pinned UID through a private pipe. No database connection.
const {verify}=require('./staging-owner.cjs'),assert=require('node:assert/strict');
async function negatives(uid){
 const now=Math.floor(Date.now()/1000),project='nails-by-divya-staging';
 const record={uid,email:'hersraghav93@gmail.com',emailVerified:true};
 const claims={uid,sub:uid,email:record.email,email_verified:true,iat:now,auth_time:now,exp:now+3600,iss:'https://securetoken.google.com/'+project,aud:project,firebase:{sign_in_provider:'custom'}};
 const auth={app:{options:{projectId:project}},verifyIdToken:async(_,check)=>{assert.equal(check,true);return claims},getUser:async()=>record};
 const proof={environment:'staging',authorization:'RC2_STAGING_OWNER_20261212:grant',uid,action:'grant',auth};
 await verify(proof);
 let denied=0;
 async function reject(change){await assert.rejects(verify({...proof,...change}));denied++}
 for(const change of [{authorization:''},{environment:'production'},{uid:'customer'},{action:'promote'},{auth:{...auth,verifyIdToken:async()=>{throw Error('revoked')}}},{auth:{...auth,getUser:async()=>({...record,disabled:true})}},{auth:{...auth,getUser:async()=>({...record,emailVerified:false})}}])await reject(change);
 for(const change of [{email:'other@example.invalid'},{uid:'other'},{aud:'unapproved'},{iss:'other'},{email_verified:false},{exp:now-1},{auth_time:now-360},{firebase:{sign_in_provider:'anonymous'}}])await reject({auth:{...auth,verifyIdToken:async()=>({...claims,...change})}});
 return denied;
}
module.exports={negatives};
