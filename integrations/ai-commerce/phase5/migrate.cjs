'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sql=fs.readFileSync(path.join(__dirname,'migrations/010_nbd_divv2_release.sql'),'utf8').replace(/\r\n/g,'\n');
const checksum=crypto.createHash('sha256').update(sql).digest('hex'),id='010_nbd_divv2_release';
async function migrate(pool,{apply=false,backup,environment="staging"}={}){
 const db=await pool.connect();try{
  await db.query('BEGIN');await db.query('SET LOCAL lock_timeout=\'5s\'');await db.query('SELECT pg_advisory_xact_lock(742910500)');
  const exists=(await db.query("SELECT to_regclass('public.nbd_release_migrations') AS ledger")).rows[0].ledger;
  const previous=exists?(await db.query('SELECT * FROM public.nbd_release_migrations WHERE id=$1',[id])).rows[0]:null;
  if(previous){if(previous.checksum!==checksum)throw Error('MIGRATION_CHECKSUM_DRIFT');await db.query('ROLLBACK');return {id,checksum,status:'applied'};}
  if(!apply){await db.query('ROLLBACK');return {id,checksum,status:'pending'};}
  if(!backup?.restoreVerified||backup.environment!==environment)throw Error('VERIFIED_RESTORE_RECEIPT_REQUIRED');
  const target=(await db.query('SELECT current_database() AS name')).rows[0].name;
  if(backup.database!==target)throw Error('BACKUP_TARGET_MISMATCH');
  if((await db.query("SELECT to_regclass('public.checkout_attempts') AS existing")).rows[0].existing===null)throw Error('CHECKOUT_009_REQUIRED');
  if((await db.query("SELECT 1 FROM pg_namespace WHERE nspname IN ('nbd_ai','nbd_promotions','nbd_operator4','nbd_promotion_console')")).rowCount)throw Error('PARTIAL_SCHEMA_REQUIRES_REVIEW');
  await db.query(sql);await db.query('CREATE TABLE IF NOT EXISTS public.nbd_release_migrations(id text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');await db.query('INSERT INTO public.nbd_release_migrations(id,checksum) VALUES($1,$2)',[id,checksum]);await db.query('COMMIT');return {id,checksum,status:'applied'};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
if(require.main===module)(async()=>{const args=process.argv.slice(2),apply=args[0]==='--apply',environment=args[1]==='--approve-production'?'production':'staging';if(!['--status','--apply'].includes(args[0])||apply&&!['--approve-staging','--approve-production'].includes(args[1]))throw Error('Use --status or --apply --approve-staging|--approve-production <restore-receipt.json>');const url=process.env.NBD5_MIGRATION_DATABASE_URL;if(!url)throw Error('MIGRATION_DATABASE_REQUIRED');const backup=apply?JSON.parse(fs.readFileSync(args[2],'utf8')):undefined;if(apply){const target=new URL(url),fingerprint=crypto.createHash('sha256').update(target.hostname+target.pathname).digest('hex');if(backup.targetFingerprint!==fingerprint)throw Error('BACKUP_SERVER_FINGERPRINT_MISMATCH');if(environment==='production'&&process.env.NBD5_APPROVED_CANDIDATE!==require('./ARTIFACT-production.json').artifactHash)throw Error('EXPLICIT_PRODUCTION_CANDIDATE_APPROVAL_REQUIRED');}const pool=new(require('pg').Pool)({connectionString:url,max:1});try{console.log(JSON.stringify(await migrate(pool,{apply,backup,environment})));}finally{await pool.end();}})().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={migrate,checksum};
