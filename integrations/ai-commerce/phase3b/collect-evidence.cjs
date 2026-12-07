"use strict";
// Explicit localhost evidence capture. No registration, messaging or model call.
const fs=require('node:fs'),path=require('node:path'),{Pool}=require('pg'),local=require('../phase3/local.cjs');
async function main(){
 const pool=new Pool({connectionString:local.databaseUrl(),max:1});try{
  const controls=(await pool.query('SELECT inference_killed,outbound_killed,marketing_killed FROM nbd_ai.controls')).rows[0];
  const lifecycle=(await pool.query('SELECT killed FROM nbd_ai.lifecycle_controls')).rows[0];
  if(Object.values(controls).some(v=>v!==true)||!lifecycle.killed)throw Error('CONTROL_MISMATCH');
  const previews=(await pool.query('SELECT admission,count(*)::int count FROM nbd_ai.divv2_events GROUP BY admission')).rows;
  const whatsapp=(await pool.query("SELECT count(*)::int count FROM nbd_ai.inbox i JOIN nbd_ai.conversations c ON c.id=i.conversation_id WHERE c.channel='whatsapp'")).rows[0].count;
  const dispatch=(await pool.query("SELECT count(*) FILTER(WHERE attempts>0)::int attempts,count(*) FILTER(WHERE provider_id LIKE 'wamid.%')::int accepted FROM nbd_ai.outbox")).rows[0];
  const reservations=(await pool.query('SELECT count(*)::int count FROM nbd_ai.budget_reservations')).rows[0].count;
  const response=await fetch('http://127.0.0.1:8860/hub/facts',{headers:{Authorization:'Bearer '+local.readSecret('opsKey')},signal:AbortSignal.timeout(6000)});
  const facts=await response.json(),product=facts.catalogue?.products?.find(p=>p.sku==='WORK-002');
  const report={capturedAt:new Date().toISOString(),branch:'feature/nbd-ai-commerce-phase1',baseCommit:'6e02e60',externalWorkDeferredByOwner:true,controls,lifecycleKilled:lifecycle.killed,
   localPreview:{url:'http://127.0.0.1:8860/hub/',admissions:previews,actualBackendFactsRead:response.ok,verifiedCatalogueProducts:facts.catalogue?.products?.length||0,verifiedSku:product?.sku,verifiedUnitPriceINR:product?.effectivePrice,duplicateSameEventObserved:true},
   providerAcceptance:{inheritedMetaChallenge:200,inheritedDashboardRejected:403,physicalWhatsAppInboxRows:whatsapp,dispatch,NbdInferenceReservations:reservations,subscriptionApiChecks:'deferred',publication:'not_performed; requirement not established'},
   tests:{evidenceType:'observed successful test commands in this phase, not rerun by collector',intelligenceUnitTests:6,multilingualScenarios:30,offlineAuthTests:9,divv2Groups:16,lifecycleGroups:16,promotionConsoleGroups:14,existingPromotionGroups:15,existingOperatorDispatcherGroups:15,operatorHubSuite:'passed',phase3IngressSuite:'passed',browser:'mocked-API mobile/desktop passed'},
   newCloudResources:0,newPaidServices:0,productionDeployment:false,setupChecklist:'SETUP-CHECKLIST.md'};
  fs.writeFileSync(path.join(__dirname,'../PHASE3B-EVIDENCE.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({controls,lifecycleKilled:lifecycle.killed,previewAdmissions:previews,physicalWhatsAppInboxRows:whatsapp,dispatch,verifiedPrice:product?.effectivePrice,evidence:'written'}));
 }finally{await pool.end();}
}
if(require.main===module)main().catch(()=>{console.error('LOCAL_EVIDENCE_CAPTURE_FAILED');process.exitCode=1;});module.exports={main};
