"use strict";
const fs=require('node:fs'),path=require('node:path');const {Pool}=require('pg');
const {config:load,databaseUrl,root}=require('./local.cjs');
const {createPhase2App}=require('../phase2-app.cjs'),{createIngress}=require('../ingress.cjs');
const {OperatorService}=require('../operator-phase3/service.cjs'),{mountOperatorRouter}=require('../operator-phase3/router.cjs');
async function start(){
 const config=load(), pool=new Pool({connectionString:databaseUrl(),max:4,connectionTimeoutMillis:5000,statement_timeout:10000});
 pool.on('error',()=>console.error('LOCAL_TEST_DATABASE_UNAVAILABLE'));
 await pool.query(fs.readFileSync(path.join(__dirname,'../operator-phase3/schema.sql'),'utf8'));
 await pool.query(fs.readFileSync(path.join(__dirname,'receipts.sql'),'utf8'));
 await pool.query(`CREATE TABLE IF NOT EXISTS nbd_ai.phase3_admissions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,kind text NOT NULL,synthetic boolean NOT NULL, event_id text,observed_at timestamptz NOT NULL DEFAULT now())`);
 const controls=(await pool.query('SELECT * FROM nbd_ai.controls')).rows[0];if(!controls.inference_killed||!controls.outbound_killed||!controls.marketing_killed)throw Error('KILL_SWITCHES_REQUIRED');
 let operator,receipts;
 const base=createPhase2App({pool,config,extensions:[({app,store})=>{
   operator=new OperatorService(store,config,{outbound:new (require('../outbound.cjs').Outbound)(store,config)}); // No transport, token callback, activation or approval key.
   receipts=new (require('./receipts.cjs').DurableReceipts)(store,config,operator.outbound);
   app.use('/operator',mountOperatorRouter({service:operator,opsKey:config.opsKey,origin:'http://127.0.0.1:8848'}));
 }],onVerifiedChallenge:(_channel,proof)=>pool.query("INSERT INTO nbd_ai.phase3_admissions(kind,synthetic) VALUES('challenge',$1)",[proof.synthetic]),
 onVerifiedPayload:async(body)=>{await receipts.admit(body);await receipts.reconcile();for(const entry of body.entry||[])for(const change of entry.changes||[]){
   const value=change.value||{};
   for(const m of value.messages||[]){if(m.from!=='917307622189')continue;
     const id=require('../security.cjs').identity(config,'event','whatsapp',value.metadata.phone_number_id,m.id);
     const found=(await pool.query('SELECT kind FROM nbd_ai.inbox WHERE id=$1',[id])).rows[0];
     if(found)await pool.query('INSERT INTO nbd_ai.phase3_admissions(kind,synthetic,event_id) VALUES($1,$2,$3)',[found.kind,m.id.startsWith('wamid.NBD_SYNTH_'),id]);
   }
   for(const s of value.statuses||[])if(s.recipient_id==='917307622189'&&['sent','delivered','read','failed'].includes(s.status))await pool.query("INSERT INTO nbd_ai.phase3_admissions(kind,synthetic) VALUES('delivery_status',$1)",[String(s.id).startsWith('wamid.NBD_SYNTH_')]);
 }}});
 const server=base.app.listen(8848,'127.0.0.1');const guard=createIngress({meta:config.meta,enabledChannels:['whatsapp'],enableEmail:false,
  observe:entry=>{const file=path.join(root,'guard-status.jsonl');if(fs.existsSync(file)&&fs.statSync(file).size>1048576)fs.truncateSync(file,0);fs.appendFileSync(file,JSON.stringify({...entry,at:new Date().toISOString()})+'\n');}}).listen(8850,'127.0.0.1');
 fs.writeFileSync(path.join(root,'session.json'),JSON.stringify({pid:process.pid,backend:8848,guard:8850,startedAt:new Date().toISOString(),sends:'disabled',inference:'disabled'}));
 console.log('NBD supervised WhatsApp-only test listeners ready; inference and sends disabled');
 const worker=new(require('./review-worker.cjs').ReviewWorker)(operator,receipts);
 const timer=setInterval(()=>worker.tick().catch(()=>console.error('LOCAL_REVIEW_WORKER_RETRY_PENDING')),2000);timer.unref();
 const stop=()=>{clearInterval(timer);guard.close();server.close(()=>pool.end());};process.once('SIGINT',stop);process.once('SIGTERM',stop);
 return {server,guard,pool,operator};
}
if(require.main===module)start().catch(()=>{console.error('NBD_PHASE3_START_FAILED_CHECK_PRIVATE_PROVISIONING');process.exitCode=1;});
module.exports={start};
