"use strict";
const fs=require('node:fs'),path=require('node:path'),express=require('express'),{Pool}=require('pg');
const local=require('../phase3/local.cjs'),{Store}=require('../store.cjs'),{Outbound}=require('../outbound.cjs'),{OperatorService}=require('../operator-phase3/service.cjs');
const {Intelligence}=require('./intelligence.cjs'),{createHub}=require('./hub.cjs');
async function start(){
 // Website preview has no reason to load any Meta/provider credential.
 const config=require('../config.cjs').validate({mode:'dry-run',identityKey:local.readSecret('identityKey'),toolKey:local.readSecret('toolKey'),opsKey:local.readSecret('opsKey'),dataKey:Buffer.from(local.readSecret('dataKey'),'base64'),backendOrigin:'https://nails-ai-backend.onrender.com',testBindings:[{channel:'website',accountId:'nbd-divv2-local',subjectId:'owner-preview'}],meta:{}});
 const pool=new Pool({connectionString:local.databaseUrl(),max:4,connectionTimeoutMillis:5000,statement_timeout:10000});pool.on('error',()=>console.error('LOCAL_PREVIEW_DATABASE_UNAVAILABLE'));
 if(!(await pool.query('SELECT id FROM nbd_ai.controls WHERE inference_killed AND outbound_killed AND marketing_killed')).rowCount)throw Error('LOCAL_PREVIEW_KILL_SWITCHES_REQUIRED');
 await pool.query(fs.readFileSync(path.join(__dirname,'../divv2/schema.sql'),'utf8'));
 const exists=(await pool.query("SELECT 1 FROM information_schema.tables WHERE table_schema='nbd_ai' AND table_name='lifecycle_jobs'")).rowCount;
 if(!exists){const db=await pool.connect();try{await db.query('BEGIN');await db.query(fs.readFileSync(path.join(__dirname,'lifecycle/schema.sql'),'utf8'));await db.query('COMMIT');}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
 const store=new Store(pool,config),outbound=new Outbound(store,config),operator=new OperatorService(store,config,{outbound}),core=new Intelligence(config),app=express();
 const previewService=new(require('../divv2/service.cjs').Divv2Service)({store,config,core});
 app.disable('x-powered-by');app.use((req,res,next)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});next();});app.get('/',(req,res)=>res.redirect('/hub/'));
 app.use('/hub',createHub({store,config,operator,core,previewService,origin:'http://127.0.0.1:8860'}));
 app.use('/divv2',require('../divv2/router.cjs').createDivv2Router({service:previewService,origin:'http://127.0.0.1:8860',opsKey:config.opsKey}));
 app.get('/offers-info',(req,res)=>res.set({'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"}).type('html').send('<!doctype html><title>Inactive promotion management</title><h1>Inactive promotion proposals</h1><p>The verified-admin promotion console runs in a disposable catalogue fixture. It supports inactive proposals, validated terms, concurrent revisions, idempotency and audit history. No active offer can be published here.</p><p>Start the separate fixture console from the setup checklist. An operator key alone never grants business discount administration.</p>'));
 app.use((req,res)=>res.status(404).json({error:'LOCAL_PREVIEW_ROUTE_NOT_FOUND'}));app.use((err,req,res,next)=>res.status(400).json({error:'LOCAL_PREVIEW_REQUEST_REJECTED'}));
 const server=app.listen(8860,'127.0.0.1',()=>console.log('NBD Divv2/operator preview at http://127.0.0.1:8860/hub/; sends and inference disabled'));
 try{await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});}catch(e){await pool.end();throw e;}
 fs.writeFileSync(path.join(local.root,'preview3b-session.json'),JSON.stringify({pid:process.pid,port:8860,startedAt:new Date().toISOString()}));
 const stop=()=>server.close(()=>pool.end());process.once('SIGTERM',stop);process.once('SIGINT',stop);return {server,pool,app,core};
}
if(require.main===module)start().catch(()=>{console.error('LOCAL_DIVV2_PREVIEW_START_FAILED');process.exitCode=1;});module.exports={start};
