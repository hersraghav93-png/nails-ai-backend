"use strict";
const fs=require('node:fs'),path=require('node:path'); const {spawnSync}=require('node:child_process');
const {Pool}=require('pg'); const {root,readSecret,databaseUrl}=require('./local.cjs');
const data=path.join(root,'postgres'), bin='D:\\PostgreSQL\\18\\bin';
function pg(name,args) {const r=spawnSync(path.join(bin,name+'.exe'),args,{windowsHide:true,stdio:'ignore',timeout:60000,env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:process.env.TEMP,PGPASSWORD:readSecret('pgPassword')}});if(r.status!==0)throw Error('LOCAL_TEST_POSTGRES_'+name.toUpperCase()+'_FAILED');}
async function main(){
  fs.mkdirSync(root,{recursive:true});
  if(!fs.existsSync(path.join(data,'PG_VERSION'))){
    const pw=path.join(root,'init-password');fs.writeFileSync(pw,readSecret('pgPassword'));
    try{pg('initdb',['-D',data,'-U','nbd_ai_test_owner','--pwfile',pw,'--auth=scram-sha-256','--encoding=UTF8','--locale=C']);}finally{fs.unlinkSync(pw);}
    fs.appendFileSync(path.join(data,'postgresql.conf'),"\nlisten_addresses='127.0.0.1'\nport=55483\nlogging_collector=off\nlog_statement='none'\nlog_min_error_statement='panic'\n");
  }
  const status=spawnSync(path.join(bin,'pg_ctl.exe'),['-D',data,'status'],{windowsHide:true,stdio:'ignore'});
  if(status.status!==0)pg('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-w','start']);
  const url=databaseUrl(), admin=new Pool({connectionString:url.replace('/nbd_ai_test_phase3','/postgres'),max:1});
  try{const exists=await admin.query("SELECT 1 FROM pg_database WHERE datname='nbd_ai_test_phase3'");if(!exists.rowCount)await admin.query('CREATE DATABASE nbd_ai_test_phase3');}finally{await admin.end();}
  const pool=new Pool({connectionString:url,max:1});
  try{
    const exists=await pool.query("SELECT 1 FROM pg_namespace WHERE nspname='nbd_ai'");
    if(!exists.rowCount){await pool.query('BEGIN');try{for(const f of ['schema.sql','phase2.sql'])await pool.query(fs.readFileSync(path.join(__dirname,'..',f),'utf8'));await pool.query('COMMIT');}catch(e){await pool.query('ROLLBACK');throw e;}}
    const c=(await pool.query('SELECT * FROM nbd_ai.controls')).rows[0];
    if(!c.inference_killed||!c.outbound_killed||!c.marketing_killed)throw Error('LOCAL_TEST_CONTROLS_MUST_BE_KILLED');
    console.log('PERSISTENT_LOOPBACK_TEST_DATABASE_READY; no production database accessed');
  }finally{await pool.end();}
}
if(require.main===module)main().catch(()=>{console.error('LOCAL_TEST_DATABASE_SETUP_FAILED');process.exitCode=1;});
module.exports={main};
