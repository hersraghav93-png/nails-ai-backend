"use strict";
const tls=require('node:tls'),crypto=require('node:crypto');const {config}=require('./local.cjs');
async function main(){
 const host='commerce-test.nailsbydivya.store';const certificate=await new Promise((resolve,reject)=>{const s=tls.connect({host,port:443,servername:host,rejectUnauthorized:true},()=>{const c=s.getPeerCertificate();resolve({authorized:s.authorized,protocol:s.getProtocol(),issuer:c.issuer?.CN,validTo:c.valid_to});s.end();});s.on('error',reject);s.setTimeout(15000,()=>s.destroy(Error('TLS_TIMEOUT')));});
 const routes=[];for(const path of ['/ops/status','/operator/','/tools/call','/api/admin','/meta/instagram','/meta/messenger','/p2/email/webhook','/p2/email/confirm/'+'a'.repeat(43),'/p2/email/unsubscribe/'+'a'.repeat(43),'/health']){const r=await fetch('https://'+host+path,{signal:AbortSignal.timeout(15000)});if(r.status!==404||r.headers.get('cache-control')!=='no-store')throw Error('PUBLIC_ISOLATION_FAILED');routes.push({path,status:r.status,cache:r.headers.get('cache-control')});await r.body?.cancel();}
 const cfg=config(),url=new URL('https://'+host+'/meta/whatsapp');url.searchParams.set('hub.mode','subscribe');url.searchParams.set('hub.verify_token',cfg.meta.whatsapp.verifyToken);url.searchParams.set('hub.challenge','NBD_SYNTH_PUBLIC_ACCEPTANCE');
 const r=await fetch(url,{signal:AbortSignal.timeout(15000)});if(r.status!==200||await r.text()!=='NBD_SYNTH_PUBLIC_ACCEPTANCE')throw Error('CHALLENGE_PROBE_FAILED');
 const body={object:'whatsapp_business_account',entry:[{id:'1662536298655967',changes:[{field:'messages',value:{metadata:{phone_number_id:'1415796158291311'},messages:[]}}]}]};
 async function post(value,valid=true){const raw=JSON.stringify(value);const r=await fetch('https://'+host+'/meta/whatsapp',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'content-type':'application/json','x-hub-signature-256':valid?'sha256='+crypto.createHmac('sha256',cfg.meta.whatsapp.appSecret).update(raw).digest('hex'):'sha256='+'0'.repeat(64)},body:raw});await r.body?.cancel();return r.status;}
 const valid=await post(body),invalid=await post(body,false);body.entry[0].id='9999999999999999';const wrongBusiness=await post(body);
 if(valid!==200||invalid!==401||wrongBusiness!==403)throw Error('SIGNATURE_BINDING_PROBE_FAILED');
 const report={at:new Date().toISOString(),certificate,routes,syntheticChallengeStatus:r.status,syntheticSignedEmptyStatus:valid,invalidSignatureStatus:invalid,wrongBusinessStatus:wrongBusiness,customerMessagesCreated:0};console.log(JSON.stringify(report,null,2));return report;
}
if(require.main===module)main().catch(()=>{console.error('PUBLIC_TEST_ACCEPTANCE_FAILED');process.exitCode=1;});
module.exports={main};
