"use strict";
// Explicit supervised test of ONLY our dedicated persistent loopback cluster.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process'),{Pool}=require('pg');const {root,databaseUrl,readSecret}=require('./local.cjs');
async function main(){
 const data=fs.realpathSync(path.join(root,'postgres'));
 if(path.dirname(data)!==fs.realpathSync(root)||path.basename(data)!=='postgres')throw Error('UNSAFE_TEST_CLUSTER');
 const pid=fs.readFileSync(path.join(data,'postmaster.pid'),'utf8').split(/\r?\n/);
 if(fs.realpathSync(pid[1])!==data||pid[3]!=='55483')throw Error('TEST_CLUSTER_BINDING_MISMATCH');
 const connectionString=databaseUrl(),probe=crypto.randomUUID();let pool=new Pool({connectionString,max:1});
 await pool.query('CREATE TABLE IF NOT EXISTS nbd_ai.durability_probes(id uuid PRIMARY KEY,created_at timestamptz NOT NULL DEFAULT now())');
 await pool.query('INSERT INTO nbd_ai.durability_probes(id) VALUES($1)',[probe]);await pool.end();
 const url=new URL('https://commerce-test.nailsbydivya.store/meta/whatsapp');url.searchParams.set('hub.mode','subscribe');url.searchParams.set('hub.verify_token',readSecret('verifyToken'));url.searchParams.set('hub.challenge','NBD_SYNTH_DURABILITY');
 function ctl(args){const r=spawnSync('D:\\PostgreSQL\\18\\bin\\pg_ctl.exe',['-D',data,...args],{windowsHide:true,stdio:'ignore',timeout:60000});if(r.status!==0)throw Error('TEST_POSTGRES_CONTROL_FAILED');}
 let unavailable;
 try{ctl(['-w','-m','fast','stop']);const r=await fetch(url,{signal:AbortSignal.timeout(15000)});unavailable={status:r.status,retryAfter:r.headers.get('retry-after')};if(r.status!==503)throw Error('OUTAGE_ACKNOWLEDGEMENT_UNSAFE');}
 finally{ctl(['-l',path.join(root,'postgres.log'),'-w','start']);}
 pool=new Pool({connectionString,max:1});try{
  const retained=(await pool.query('SELECT 1 FROM nbd_ai.durability_probes WHERE id=$1',[probe])).rowCount===1;
  if(!retained)throw Error('PERSISTENT_TEST_DATA_LOST');
  const restored=await fetch(url,{signal:AbortSignal.timeout(15000)});if(restored.status!==200||await restored.text()!=='NBD_SYNTH_DURABILITY')throw Error('CALLBACK_RECOVERY_FAILED');
  console.log(JSON.stringify({at:new Date().toISOString(),dedicatedClusterOnly:true,loopbackPort:55483,outage:unavailable,persistedAfterRestart:retained,recoveredCallbackStatus:restored.status,customerMessagesCreated:0}));
 }finally{await pool.end();}
}
if(require.main===module)main().catch(()=>{console.error('LOCAL_TEST_DURABILITY_CHECK_FAILED');process.exitCode=1;});
module.exports={main};
