"use strict";
// Read-only Meta verification. Explicitly invoked after fresh local provisioning;
// never imported by the public listener and never sends a WhatsApp message.
const fs=require('node:fs'),path=require('node:path');
const {TEST}=require('../operator-phase3/transport.cjs');const {fault}=require('../config.cjs');
async function inspect({fetcher=fetch,accessToken,appSecret,provenance,now=Date.now()}){
 if(provenance?.exposedAuthorizationRevoked!==true||provenance.appId!==TEST.appId||!Number.isFinite(Date.parse(provenance.provisionedAt))||Date.parse(provenance.provisionedAt)>now||Date.parse(provenance.provisionedAt)<now-86400000)throw fault('FRESH_REVOKED_TEST_AUTHORIZATION_REQUIRED',403);
 if(typeof accessToken!=='string'||accessToken.length<32||typeof appSecret!=='string'||appSecret.length<32)throw fault('TEST_TOKEN_REQUIRED',403);
 const url=new URL(`https://graph.facebook.com/${TEST.version}/debug_token`);url.searchParams.set('input_token',accessToken);
 let response;try{response=await fetcher(url,{headers:{Authorization:'Bearer '+TEST.appId+'|'+appSecret},redirect:'error',signal:AbortSignal.timeout(10000)});}catch{throw fault('META_TOKEN_CHECK_UNAVAILABLE',503);}
 if(!response.ok){await response.body?.cancel().catch(()=>{});throw fault('META_TOKEN_CHECK_REJECTED',403);}
 const reader=response.body.getReader(),parts=[];let size=0;
 try{while(true){const p=await reader.read();if(p.done)break;size+=p.value.length;if(size>32768)throw fault('META_TOKEN_CHECK_REJECTED',403);parts.push(Buffer.from(p.value));}}finally{await reader.cancel().catch(()=>{});}
 const text=Buffer.concat(parts).toString('utf8');
 let d;try{d=JSON.parse(text).data;}catch{throw fault('META_TOKEN_CHECK_REJECTED',403);}
 if(d?.is_valid!==true||String(d.app_id)!==TEST.appId||!Array.isArray(d.scopes)||!d.scopes.includes('whatsapp_business_messaging')||!Number.isSafeInteger(d.expires_at)||d.expires_at*1000<=now+30000)throw fault('META_TEST_TOKEN_BINDING_REJECTED',403);
 if(d.data_access_expires_at && d.data_access_expires_at*1000<=now+30000)throw fault('META_TEST_TOKEN_BINDING_REJECTED',403);
 const assetBound=Array.isArray(d.granular_scopes)&&d.granular_scopes.some(s=>s.scope==='whatsapp_business_messaging'&&Array.isArray(s.target_ids)&&s.target_ids.some(id=>[TEST.phoneId,TEST.wabaId].includes(String(id))));
 if(!assetBound)throw fault('META_TEST_ASSET_GRANT_NOT_VERIFIED',403);
 return {provenance:'fresh-owner-provisioned-test-token',appId:TEST.appId,phoneId:TEST.phoneId,scopes:d.scopes,expiresAt:d.expires_at*1000,accessToken};
}
async function main(){
 const {root,readSecret}=require('./local.cjs');
 const result=await inspect({accessToken:readSecret('accessToken'),appSecret:readSecret('appSecret'),provenance:JSON.parse(fs.readFileSync(path.join(root,'token-provenance.json'),'utf8').replace(/^\uFEFF/,''))});
 console.log(JSON.stringify({valid:true,appBound:true,assetBound:true,messagingScope:true,expiresAt:new Date(result.expiresAt).toISOString(),sending:'disabled'}));
}
if(require.main===module)main().catch(e=>{console.error(/^[A-Z_]+$/.test(e.code||'')?e.code:'META_PRIVATE_TOKEN_NOT_READY');process.exitCode=1;});
module.exports={inspect};
