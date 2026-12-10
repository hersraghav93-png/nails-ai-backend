'use strict';
const crypto=require('node:crypto');
const {fault}=require('../../config.cjs');
const {identity}=require('../../security.cjs');
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const KINDS=['sizing','custom_design','booking','order_help','other'];
// This adapter is trusted backend code. It exposes no database handle/model tool.
class LifecycleBackend {
  constructor({pool,config,sessions,website,now=()=>new Date()}={}){if(!pool||!config?.identityKey||!sessions||!website)throw fault('LIFECYCLE_BACKEND_CONFIGURATION_REQUIRED');Object.assign(this,{pool,config,sessions,website,now});this.readAuthoritativeState=this.read.bind(this);this.verifyEntity=this.verifyEntity.bind(this);}
  time(){return new Date(this.now());}
  async tx(fn){const db=await this.pool.connect();try{await db.query('BEGIN');const r=await fn(db);await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
  async customer(db,id){
    if(!UUID.test(id||''))throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);
    const row=(await db.query(`SELECT u.* FROM users u WHERE u.id=$1 AND u.is_active=true
      AND (u.email_verified_at IS NOT NULL OR u.phone_verified_at IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id)`,[id])).rows[0];
    if(!row)throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);return row;
  }
  async context(cookie,purpose='events'){
    const ctx=await this.sessions.scope(cookie,purpose);
    if(!ctx.verified||!UUID.test(ctx.customerId||''))throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);
    await this.customer(this.pool,ctx.customerId);return ctx;
  }
  async syncWebsiteConsent(cookie){
    const c=await this.sessions.validate(cookie);
    if(!c.verified||!c.customerId)throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);
    let session=await this.website.session({verified:true,role:'customer',id:c.customerId});
    const row=(await this.pool.query('SELECT * FROM nbd_ai.website_subjects WHERE id=$1',[session.subjectId])).rows[0];
    for(const p of ['tracking','marketing','followup'])if(row[p+'_consent']!==c.consent[p])
      session.token=(await this.website.consent(session.token,p,c.consent[p],'Verified local customer session explicitly updated optional consent')).token;
    return session;
  }
  async saveProduct(cookie,{sku,saved=true}={}){
    if(typeof sku!=='string'||!/^[A-Z]{2,10}-\d{2,8}$/.test(sku)||typeof saved!=='boolean')throw fault('INVALID_SAVED_PRODUCT');
    const c=saved?await this.context(cookie):await this.sessions.validate(cookie);
    if(!c.verified||!c.customerId)throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);
    const result=await this.tx(async db=>{
      const product=(await db.query('SELECT id FROM products WHERE sku=$1 AND (is_archived=false OR $2=false)',[sku,saved])).rows[0];
      if(!product)throw fault('PRODUCT_NOT_FOUND',404);
      const row=(await db.query(`INSERT INTO nbd_ai.saved_products(id,customer_id,product_id,saved,updated_at) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(customer_id,product_id) DO UPDATE SET saved=EXCLUDED.saved,
        version=CASE WHEN nbd_ai.saved_products.saved IS DISTINCT FROM EXCLUDED.saved THEN nbd_ai.saved_products.version+1 ELSE nbd_ai.saved_products.version END,
        updated_at=CASE WHEN nbd_ai.saved_products.saved IS DISTINCT FROM EXCLUDED.saved THEN EXCLUDED.updated_at ELSE nbd_ai.saved_products.updated_at END RETURNING *`,[crypto.randomUUID(),c.customerId,product.id,saved,this.time()])).rows[0];
      return {id:row.id,saved:row.saved,version:row.version,sendAllowed:false};
    });
    if(saved){const s=await this.syncWebsiteConsent(cookie);await this.website.record(s.token,{id:`saved-${result.id}-${result.version}`,type:'product_saved',entity:result.id,skus:[sku]},{verifyEntity:this.verifyEntity});}
    return result;
  }
  async saved(cookie){const c=await this.context(cookie);return (await this.pool.query(`SELECT s.id,p.sku,s.version FROM nbd_ai.saved_products s JOIN products p ON p.id=s.product_id WHERE s.customer_id=$1 AND s.saved=true AND p.is_archived=false ORDER BY s.updated_at DESC LIMIT 100`,[c.customerId])).rows;}
  async requestFollowup(cookie,{kind,idempotencyKey}={}){
    if(!KINDS.includes(kind)||typeof idempotencyKey!=='string'||!/^[\w-]{8,128}$/.test(idempotencyKey))throw fault('INVALID_FOLLOWUP_REQUEST');
    const c=await this.context(cookie,'lifecycle');if(!c.consent.followup)throw fault('FOLLOWUP_PERMISSION_REQUIRED',403);
    const key=identity(this.config,'requested_followup',c.customerId,idempotencyKey);
    const result=await this.tx(async db=>{
      const existing=(await db.query('SELECT * FROM nbd_ai.requested_followups WHERE customer_id=$1 AND request_key=$2',[c.customerId,key])).rows[0];
      if(existing){if(existing.kind!==kind)throw fault('FOLLOWUP_IDEMPOTENCY_CONFLICT',409);return {id:existing.id,state:existing.state,sendAllowed:false};}
      const result=(await db.query(`INSERT INTO nbd_ai.requested_followups(id,customer_id,request_key,kind,expires_at,updated_at)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(customer_id,request_key) DO NOTHING RETURNING *`,[crypto.randomUUID(),c.customerId,key,kind,new Date(this.time().getTime()+7*86400000),this.time()])).rows[0];
      const row=result||(await db.query('SELECT * FROM nbd_ai.requested_followups WHERE customer_id=$1 AND request_key=$2',[c.customerId,key])).rows[0];
      if(row.kind!==kind)throw fault('FOLLOWUP_IDEMPOTENCY_CONFLICT',409);return {id:row.id,state:row.state,sendAllowed:false};
    });
    if(result.state==='requested'){const s=await this.syncWebsiteConsent(cookie);await this.website.record(s.token,{id:`followup-${result.id}`,type:'followup_requested',entity:result.id,skus:[]},{verifyEntity:this.verifyEntity});}
    return result;
  }
  async withdrawFollowup(cookie,id){
    if(!UUID.test(id||''))throw fault('FOLLOWUP_NOT_FOUND',404);
    const c=await this.sessions.validate(cookie);
    if(!c.verified||!c.customerId)throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);
    const row=(await this.pool.query(`UPDATE nbd_ai.requested_followups SET state='withdrawn',version=version+1,updated_at=$3 WHERE id=$1 AND customer_id=$2 RETURNING id,state`,[id,c.customerId,this.time()])).rows[0];
    if(!row)throw fault('FOLLOWUP_NOT_FOUND',404);return {...row,sendAllowed:false};
  }
  async pause(cookie){
    // Human takeover is a control request and must not be lost to traffic quotas
    // or missing optional automation consent.
    const c=await this.sessions.validate(cookie);
    if(!c.verified||!c.customerId)throw fault('VERIFIED_EXISTING_CUSTOMER_REQUIRED',403);
    await this.pool.query(`INSERT INTO nbd_ai.customer_takeovers(customer_id,paused,updated_at) VALUES($1,true,$2)
      ON CONFLICT(customer_id) DO UPDATE SET paused=true,version=nbd_ai.customer_takeovers.version+1,updated_at=EXCLUDED.updated_at`,[c.customerId,this.time()]);
    return {paused:true,sendAllowed:false};
  }
  async verifyEntity(subjectId,entity,type){
    if(!UUID.test(entity||''))return false;
    const table=['cart_updated','checkout_started'].includes(type)?'carts':type==='order_completed'?'orders':type==='product_saved'?'nbd_ai.saved_products':type==='followup_requested'?'nbd_ai.requested_followups':null;
    if(type==='customer_registered')return identity(this.config,'website_subject',entity)===subjectId;
    if(!table)return false;
    const col=table.startsWith('nbd_ai.')?'customer_id':'user_id';
    const row=(await this.pool.query(`SELECT ${col} AS owner FROM ${table} WHERE id=$1`,[entity])).rows[0];
    return !!row?.owner&&identity(this.config,'website_subject',row.owner)===subjectId;
  }
  async read({subjectId,customerId,entities}){
    if(identity(this.config,'website_subject',customerId)!==subjectId||!Array.isArray(entities)||entities.length>200)throw fault('WORKFLOW_IDENTITY_REJECTED',403);
    return this.tx(async db=>{
      // A consistent DB snapshot covers current ownership, requests and takeover.
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const customer=await this.customer(db,customerId);
      const takeover=(await db.query('SELECT * FROM nbd_ai.customer_takeovers WHERE customer_id=$1',[customerId])).rows[0];
      const base={owned:false,current:false,takeover:takeover?.paused===true,version:'missing'},result={};
      for(const item of entities){
        if(!item||typeof item.entity!=='string'||identity(this.config,'website_entity',subjectId,item.entity)!==item.digest)throw fault('WORKFLOW_ENTITY_MISMATCH',403);
        let value={...base};
        if(['cart_updated','checkout_started'].includes(item.type)&&UUID.test(item.entity)){
          const cart=(await db.query(`SELECT c.*,(SELECT count(*)::integer FROM cart_items ci WHERE ci.cart_id=c.id) AS item_count,
            EXISTS(SELECT 1 FROM checkout_attempts ca JOIN orders o ON o.id=ca.order_id WHERE ca.cart_id=c.id AND o.user_id=$2) AS converted
            FROM carts c WHERE c.id=$1 AND c.user_id=$2`,[item.entity,customerId])).rows[0];
          if(cart)value={...base,owned:true,current:new Date(cart.expires_at)>this.time(),version:String(new Date(cart.updated_at).getTime())+':'+cart.item_count,converted:cart.converted,emptyCart:cart.item_count===0};
        }else if(item.type==='order_completed'&&UUID.test(item.entity)){
          const order=(await db.query('SELECT id FROM orders WHERE id=$1 AND user_id=$2',[item.entity,customerId])).rows[0];
          if(order)value={...base,owned:true,current:true,version:'order-owned',converted:true};
        }else if(item.type==='product_saved'&&UUID.test(item.entity)){
          const saved=(await db.query(`SELECT s.*,p.is_available,p.is_archived,
            EXISTS(SELECT 1 FROM order_items oi JOIN orders o ON o.id=oi.order_id
              WHERE oi.product_id=s.product_id AND o.user_id=$2 AND o.created_at>=s.updated_at) AS converted
            FROM nbd_ai.saved_products s JOIN products p ON p.id=s.product_id WHERE s.id=$1 AND s.customer_id=$2`,[item.entity,customerId])).rows[0];
          if(saved)value={...base,owned:true,current:!saved.is_archived&&saved.is_available,saved:saved.saved,version:String(saved.version),converted:saved.converted,emptyCart:false};
        }else if(item.type==='followup_requested'&&UUID.test(item.entity)){
          const followup=(await db.query('SELECT * FROM nbd_ai.requested_followups WHERE id=$1 AND customer_id=$2',[item.entity,customerId])).rows[0];
          if(followup)value={...base,owned:true,current:new Date(followup.expires_at)>this.time(),followupRequested:followup.state==='requested',version:String(followup.version)};
        }else if(item.type==='customer_registered'&&item.entity===customerId){
          value={...base,owned:true,current:true,registered:true,version:String(new Date(customer.created_at).getTime())};
        }
        // Offer-review stays unsupported here: no promotion approval is inferred.
        result[item.digest]=value;
      }
      return {subjectId,customerVerified:true,verifiedAt:this.time().toISOString(),entities:result};
    });
  }
}
module.exports={LifecycleBackend};
