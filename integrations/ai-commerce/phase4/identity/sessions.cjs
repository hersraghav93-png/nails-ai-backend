'use strict';
const crypto=require('node:crypto');
const {fault}=require('../../config.cjs');
const {identity}=require('../../security.cjs');
const COOKIE='nbd_customer_session';
const CONSENTS=['support','tracking','marketing','followup'];
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
class CustomerSessions {
  constructor({pool,identityKey,verifyFirebase,resolveCustomer,now=()=>new Date(),secureCookies=true}={}) {
    if(!pool||typeof identityKey!=='string'||identityKey.length<32)throw fault('CUSTOMER_SESSION_CONFIGURATION_REQUIRED');
    Object.assign(this,{pool,identityKey,now,secureCookies});
    this.verifyFirebase=verifyFirebase||(token=>require('../../../../src/services/firebaseService').verifyIdToken(token));
    this.resolveCustomer=resolveCustomer||(async decoded=>(await pool.query('SELECT * FROM users WHERE firebase_uid=$1',[decoded.uid])).rows[0]);
  }
  time(){const d=new Date(this.now());if(!Number.isFinite(d.getTime()))throw fault('SESSION_CLOCK_INVALID');return d;}
  hash(kind,value){return crypto.createHmac('sha256',this.identityKey).update(kind+'\x1f'+value).digest('hex');}
  async tx(fn){const db=await this.pool.connect();try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
  inputs(value){
    if(value===undefined||value===null)return {};
    if(typeof value==='string')return /^Bearer /i.test(value)?{authorization:value}:{cookie:value};
    if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['authorization','cookie'].includes(k)))throw fault('SESSION_INPUT_REJECTED');
    return value;
  }
  token(value){
    if(value===undefined||value===null||value==='')return null;
    if(typeof value!=='string'||value.length>4096)throw fault('CUSTOMER_SESSION_REQUIRED',401);
    if(/^[A-Za-z0-9_-]{43}$/.test(value))return value;
    const matches=value.split(';').map(v=>v.trim()).filter(v=>v.startsWith(COOKIE+'='));
    if(matches.length===0)return null;
    if(matches.length!==1)throw fault('CUSTOMER_SESSION_REQUIRED',401);
    const token=matches[0].slice(COOKIE.length+1);
    if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw fault('CUSTOMER_SESSION_REQUIRED',401);
    return token;
  }
  cookie(token,maxAge=1800){return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${this.secureCookies?'; Secure':''}`;}
  csrfToken(cookie){const raw=this.token(cookie);if(!raw)throw fault('CUSTOMER_SESSION_REQUIRED',401);return this.hash('csrf_token',raw);}
  verifyCsrf(cookie,proof){const expected=this.csrfToken(cookie);if(typeof proof!=='string'||proof.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(proof),Buffer.from(expected)))throw fault('CUSTOMER_CSRF_REQUIRED',403);return true;}
  consentBody(value={}){
    if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(k=>!CONSENTS.includes(k))||Object.values(value).some(v=>typeof v!=='boolean'))throw fault('INVALID_CUSTOMER_CONSENT');
    return value;
  }
  async account(db,id,uidDigest){
    if(!UUID.test(id||''))throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);
    const u=(await db.query(`SELECT u.* FROM users u WHERE u.id=$1 AND u.is_active=true AND u.firebase_uid IS NOT NULL
      AND (u.email_verified_at IS NOT NULL OR u.phone_verified_at IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id)`,[id])).rows[0];
    if(!u||uidDigest!==this.hash('firebase_uid',u.firebase_uid))throw fault('CUSTOMER_ACCOUNT_CHANGED',403);
    return u;
  }
  public(row){return {authenticated:row.kind==='customer',kind:row.kind,expiresAt:new Date(row.expires_at).toISOString(),version:row.version,
    consent:Object.fromEntries(CONSENTS.map(p=>[p,row[p+'_consent']]))};}
  async session(value,body={}){
    if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(k=>k!=='consent'))throw fault('SESSION_BODY_REJECTED');
    const {authorization,cookie}=this.inputs(value),requested=this.consentBody(body.consent===undefined?{}:body.consent),now=this.time(),old=this.token(cookie);
    let customer=null,uidDigest=null,expiresAt=new Date(now.getTime()+1800000);
    if(authorization!==undefined){
      if(typeof authorization!=='string'||authorization.length>8192||!/^Bearer [^\s]+$/i.test(authorization))throw fault('AUTH_REQUIRED',401);
      let decoded;try{decoded=await this.verifyFirebase(authorization.slice(7));}catch{throw fault('INVALID_CUSTOMER_TOKEN',401);}
      if(!decoded||typeof decoded.uid!=='string'||!decoded.uid||!Number.isFinite(decoded.exp)||decoded.exp*1000<=now.getTime())throw fault('INVALID_CUSTOMER_TOKEN',401);
      const candidate=await this.resolveCustomer(decoded);
      uidDigest=this.hash('firebase_uid',decoded.uid);
      if(!candidate||candidate.firebase_uid!==decoded.uid)throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);
      const emailVerified=decoded.email_verified===true&&typeof decoded.email==='string'&&candidate.email_verified_at&&candidate.email?.toLowerCase()===decoded.email.toLowerCase();
      const phoneVerified=typeof decoded.phone_number==='string'&&candidate.phone_verified_at&&candidate.phone===decoded.phone_number;
      if(!emailVerified&&!phoneVerified)throw fault('VERIFIED_CUSTOMER_CONTACT_REQUIRED',403);
      customer=candidate;expiresAt=new Date(Math.min(expiresAt.getTime(),decoded.exp*1000));
    }else if(old){
      let existing;
      try{existing=await this.validate(cookie);}catch(e){if(e.code!=='CUSTOMER_SESSION_EXPIRED_OR_REVOKED')throw e;}
      if(existing){
        if(Object.keys(requested).length)return this.consent(cookie,requested);
        return {publicSession:existing.publicSession,setCookie:null,csrfToken:this.csrfToken(cookie)};
      }
    }
    const raw=crypto.randomBytes(32).toString('base64url'),id=crypto.randomUUID();
    return this.tx(async db=>{
      if(customer)await this.account(db,customer.id,uidDigest);
      if(!customer&&Object.entries(requested).some(([p,v])=>v&&p!=='support'))throw fault('GUEST_LIFECYCLE_CONSENT_FORBIDDEN',403);
      const bucket=this.hash('session_issue',customer?customer.id:old||'anonymous');
      await this.quota(db,bucket,10);
      if(old)await db.query('UPDATE nbd_ai.customer_sessions SET revoked_at=$2,version=version+1 WHERE token_digest=$1 AND revoked_at IS NULL',[this.hash('session_token',old),now]);
      const row=(await db.query(`INSERT INTO nbd_ai.customer_sessions(id,token_digest,customer_id,firebase_uid_digest,kind,support_consent,tracking_consent,marketing_consent,followup_consent,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[id,this.hash('session_token',raw),customer?.id||null,uidDigest,customer?'customer':'guest',requested.support===true,requested.tracking===true,requested.marketing===true,requested.followup===true,expiresAt])).rows[0];
      return {setCookie:this.cookie(raw,Math.max(1,Math.floor((expiresAt-now)/1000))),publicSession:this.public(row),csrfToken:this.csrfToken(raw)};
    });
  }
  async lookup(db,cookie,{lock=false}={}){
    const raw=this.token(cookie);if(!raw)throw fault('CUSTOMER_SESSION_REQUIRED',401);
    const row=(await db.query(`SELECT * FROM nbd_ai.customer_sessions WHERE token_digest=$1 AND revoked_at IS NULL AND expires_at>$2${lock?' FOR UPDATE':''}`,[this.hash('session_token',raw),this.time()])).rows[0];
    if(!row)throw fault('CUSTOMER_SESSION_EXPIRED_OR_REVOKED',401);
    if(row.kind==='customer')await this.account(db,row.customer_id,row.firebase_uid_digest);
    return row;
  }
  async validate(cookie){
    const row=await this.lookup(this.pool,cookie);
    return {sessionId:row.id,customerId:row.customer_id,subjectId:row.customer_id?identity(this,'website_subject',row.customer_id):null,
      verified:row.kind==='customer',role:row.kind,version:row.version,consent:Object.fromEntries(CONSENTS.map(p=>[p,row[p+'_consent']])),publicSession:this.public(row),csrfToken:this.csrfToken(cookie)};
  }
  async consent(cookie,body){
    const requested=this.consentBody(body);
    return this.tx(async db=>{
      const row=await this.lookup(db,cookie,{lock:true});
      if(row.kind==='guest'&&Object.entries(requested).some(([p,v])=>v&&p!=='support'))throw fault('GUEST_LIFECYCLE_CONSENT_FORBIDDEN',403);
      if(Object.values(requested).some(Boolean))await this.quota(db,this.hash('consent_grant',row.customer_id||row.id),10);
      for(const p of CONSENTS)if(Object.hasOwn(requested,p))row[p+'_consent']=requested[p];
      const updated=(await db.query(`UPDATE nbd_ai.customer_sessions SET support_consent=$2,tracking_consent=$3,marketing_consent=$4,followup_consent=$5,version=version+1 WHERE id=$1 RETURNING *`,[row.id,...CONSENTS.map(p=>row[p+'_consent'])])).rows[0];
      return {setCookie:null,publicSession:this.public(updated),csrfToken:this.csrfToken(cookie)};
    });
  }
  async quota(db,bucket,limit){
    const period=new Date(Math.floor(this.time().getTime()/60000)*60000);
    const r=await db.query(`INSERT INTO nbd_ai.customer_session_quota(bucket,period,used) VALUES($1,$2,1)
      ON CONFLICT(bucket,period) DO UPDATE SET used=nbd_ai.customer_session_quota.used+1 WHERE nbd_ai.customer_session_quota.used<$3 RETURNING used`,[bucket,period,limit]);
    if(!r.rowCount)throw fault('CUSTOMER_SCOPE_RATE_LIMITED',429);
  }
  async scope(cookie,purpose){
    if(!['chat','events','lifecycle'].includes(purpose))throw fault('CUSTOMER_SCOPE_REJECTED',403);
    return this.tx(async db=>{
      const row=await this.lookup(db,cookie,{lock:true});
      if(!row.support_consent&&purpose==='chat')throw fault('CUSTOMER_SUPPORT_CONSENT_REQUIRED',403);
      if(purpose!=='chat'&&(row.kind!=='customer'||!row.tracking_consent||(purpose==='lifecycle'&&!row.marketing_consent)))throw fault('CUSTOMER_LIFECYCLE_SCOPE_REQUIRED',403);
      await this.quota(db,this.hash('scope',purpose+':'+(row.customer_id||row.id)),purpose==='chat'?15:20);
      return {sessionId:row.id,customerId:row.customer_id,subjectId:row.customer_id?identity(this,'website_subject',row.customer_id):null,verified:row.kind==='customer',role:row.kind,version:row.version,consent:Object.fromEntries(CONSENTS.map(p=>[p,row[p+'_consent']]))};
    });
  }
  async revoke(cookie){
    const raw=this.token(cookie);if(raw)await this.pool.query('UPDATE nbd_ai.customer_sessions SET revoked_at=$2,version=version+1 WHERE token_digest=$1 AND revoked_at IS NULL',[this.hash('session_token',raw),this.time()]);
    return {setCookie:this.cookie('',0),publicSession:{authenticated:false,kind:'signed-out'}};
  }
}
module.exports={CustomerSessions,COOKIE};
