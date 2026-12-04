"use strict";
const fs=require('node:fs'),path=require('node:path'),{Pool}=require('pg');const {databaseUrl,root,config}=require('./local.cjs');
async function main(){const pool=new Pool({connectionString:databaseUrl(),max:1,connectionTimeoutMillis:3000});try{
 const admissions=(await pool.query('SELECT kind,synthetic,count(*)::int count FROM nbd_ai.phase3_admissions GROUP BY kind,synthetic')).rows;
 const inbox=(await pool.query('SELECT id,kind,status,provider_at FROM nbd_ai.inbox ORDER BY sequence DESC LIMIT 10')).rows;
 const controls=(await pool.query('SELECT inference_killed,outbound_killed,marketing_killed FROM nbd_ai.controls')).rows[0];
 const receiptCounts=(await pool.query('SELECT state,count(*)::int count FROM nbd_ai.pending_receipts GROUP BY state')).rows;
 const statuses=path.join(root,'guard-status.jsonl');const guard=fs.existsSync(statuses)?fs.readFileSync(statuses,'utf8').trim().split('\n').filter(Boolean).slice(-10).map(x=>JSON.parse(x)):[];
 const dispatch=(await pool.query("SELECT count(*) FILTER(WHERE o.attempts>0)::int AS attempts,count(*) FILTER(WHERE o.provider_id LIKE 'wamid.%')::int AS accepted FROM nbd_ai.outbox o JOIN nbd_ai.operator_reviews r ON r.outbox_id=o.id")).rows[0];
 const report={at:new Date().toISOString(),admissions,inbox,controls,receiptCounts,guard,realOutboundDispatch:dispatch,realInferenceCalls:0};
 if(process.argv.includes('--draft-latest')){
  const latest=(await pool.query("SELECT i.id FROM nbd_ai.inbox i JOIN nbd_ai.phase3_admissions a ON a.event_id=i.id WHERE NOT a.synthetic AND i.kind='text' ORDER BY i.sequence DESC LIMIT 1")).rows[0];
  if(latest){const cfg=config(),store=new(require('../store.cjs').Store)(pool,cfg),operator=new(require('../operator-phase3/service.cjs').OperatorService)(store,cfg);
   const existing=(await pool.query('SELECT 1 FROM nbd_ai.operator_reviews WHERE event_id=$1',[latest.id])).rowCount;
   const r=existing?await operator.review(latest.id):await operator.buildDraft(latest.id);report.latestDraft={eventId:r.id,draft:r.draft,digest:r.digest,conversation:r.conversation,sendAllowed:false};
  }else report.latestDraft='NO_REAL_INBOUND_MESSAGE';
 }
 console.log(JSON.stringify(report,null,2));
}finally{await pool.end();}}
if(require.main===module)main().catch(()=>{console.error('LOCAL_TEST_STATUS_UNAVAILABLE');process.exitCode=1;});
module.exports={main};
