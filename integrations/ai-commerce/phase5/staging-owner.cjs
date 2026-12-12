'use strict';
// Run privately with migration credentials. Never imported by the HTTP runtime.
// Only a digest of the previously verified staging record is pinned here.
const {createHash}=require('node:crypto');
const project='nails-by-divya-staging';
const digest=v=>createHash('sha256').update(v).digest('hex');
const pin='83137aec38e9dbd8b725f155af48cacb75dc34c1fc2f2216ba1d379a7cb3510e';
const email='hersraghav93@gmail.com';
const approval='RC2_STAGING_OWNER_20261212';
const endpoint='ep-green-smoke-bisnxarv.c-5.ap-southeast-1.aws.neon.tech';
function check(condition){if(!condition)throw Error('OWNER_PROOF_REJECTED')}
async function verify({environment,authorization,auth,uid,token,action},now=Math.floor(Date.now()/1000)){
 check(environment==='staging'&&auth.app.options.projectId===project);
 check(['grant','remove'].includes(action)&&authorization===approval+':'+action);
 check(typeof uid==='string'&&digest(uid)===pin);
 const t=await auth.verifyIdToken(token,true);
 check(t.uid===uid&&t.sub===uid&&t.aud===project&&t.iss==='https://securetoken.google.com/'+project);
 check(t.email===email&&t.email_verified===true&&t.firebase?.sign_in_provider==='custom');
 check([t.exp,t.iat,t.auth_time].every(Number.isInteger)&&t.exp>now&&t.iat<=now+10&&t.auth_time<=t.iat&&now-t.auth_time<=300);
 const user=await auth.getUser(uid);
 check(user.uid===uid&&user.email===email&&user.emailVerified===true&&!user.disabled);
 return uid;
}
async function provision(client,proof){
 const uid=await verify(proof),grant=proof.action==='grant';
 const tls=client.connection.stream;
 check(client.host===endpoint&&tls.authorized&&tls.encrypted&&tls.servername===endpoint);
 await client.query('BEGIN');
 try{
  const rows=async(q,p)=>(await client.query(q,p)).rows;
  const [db]=await rows("SELECT current_database() AS db,current_user AS login");
  check(db.db==='nbd_divv2_acceptance'&&db.login==='nbd_rc1_migrate');
  await rows('SELECT pg_advisory_xact_lock(742910502)');
  const [u]=await rows('SELECT id FROM users WHERE firebase_uid=$1 AND email=$2 AND email_verified_at IS NOT NULL AND is_active FOR UPDATE',[uid,email]);
  check(u);
  const events=await rows("SELECT action,diff FROM audit_logs WHERE target_entity='rc2_private_grant' AND target_id=$1 ORDER BY created_at",[approval]);
  const roles=await rows("SELECT role_id,extract(epoch FROM assigned_at)::text AS stamp FROM user_roles WHERE user_id=$1 FOR UPDATE",[u.id]);
  let stamp;
  if(grant){
   // One immutable acceptance authorization. Even after removal it is spent.
   check(!events.length&&!roles.length);
   const [row]=await rows("INSERT INTO user_roles(user_id,role_id) VALUES ($1,'super_operator') RETURNING extract(epoch FROM assigned_at)::text AS stamp",[u.id]);
   stamp=row.stamp;
  }else{
   check(events.length===1&&events[0].action==='RC2_OWNER_GRANTED');
   stamp=events[0].diff.stamp;
   check(roles.some(r=>r.role_id==='super_operator'&&r.stamp===stamp));
   check((await rows("DELETE FROM user_roles WHERE user_id=$1 AND role_id='super_operator' AND extract(epoch FROM assigned_at)=$2::numeric RETURNING 1",[u.id,stamp])).length===1);
  }
  const action=grant?'RC2_OWNER_GRANTED':'RC2_OWNER_REMOVED';
  await rows("INSERT INTO audit_logs(actor_id,actor_role,action,target_entity,target_id,diff) VALUES ($1,'private_operator',$2,'rc2_private_grant',$3,$4)",[u.id,action,approval,{stamp,role:'super_operator'}]);
  await client.query('COMMIT');
  return {action,environment:'staging',audit:true};
 }catch(e){await client.query('ROLLBACK');throw e}
}
module.exports={verify,provision};
