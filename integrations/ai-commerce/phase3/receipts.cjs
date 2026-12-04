"use strict";
const {fault}=require('../config.cjs'),{identity,seal,unseal}=require('../security.cjs');
class DurableReceipts {
 constructor(store,config,outbound){this.store=store;this.config=config;this.outbound=outbound;}
 async admit(body){
  if(body?.object!=='whatsapp_business_account')throw fault('INVALID_META_OBJECT');
  const receipts=[];
  for(const entry of body.entry||[]){
   if(this.config.meta.whatsapp.businessAccountId && entry.id!==this.config.meta.whatsapp.businessAccountId)throw fault('UNAPPROVED_TEST_BUSINESS',403);
   for(const change of entry.changes||[]){if(change.field!=='messages')continue;
    const value=change.value||{},accountId=value.metadata?.phone_number_id;
    if(!this.config.testBindings.some(b=>b.channel==='whatsapp'&&b.accountId===accountId))throw fault('UNAPPROVED_TEST_ACCOUNT',403);
    if(!Array.isArray(value.statuses||[]))throw fault('INVALID_DELIVERY_EVENT');
    for(const s of value.statuses||[]){
     if(!this.config.testBindings.some(b=>b.channel==='whatsapp'&&b.accountId===accountId&&b.subjectId===s.recipient_id))continue;
     const status={sent:'accepted',delivered:'delivered',read:'read',failed:'failed'}[s.status];if(!status)continue;
     const time=Number(s.timestamp)*1000;
     if(typeof s.id!=='string'||s.id.length>512||!Number.isFinite(time)||time<=0||time>Date.now()+300000)throw fault('INVALID_DELIVERY_EVENT');
     receipts.push({channel:'whatsapp',accountId,subjectId:s.recipient_id,providerId:s.id,eventId:`${s.id}:${s.status}:${s.timestamp}`,status,timestamp:new Date(time).toISOString()});
     if(receipts.length>100)throw fault('DELIVERY_BATCH_TOO_LARGE',413);
    }
   }
  }
  await this.store.tx(async db=>{for(const r of receipts){const id=identity(this.config,'pending_receipt',r.accountId,r.eventId);await db.query('INSERT INTO nbd_ai.pending_receipts(id,ciphertext) VALUES($1,$2) ON CONFLICT(id) DO NOTHING',[id,seal(this.config,r,id)]);}});
  return {durablyStored:receipts.length};
 }
 async reconcile(){
  const rows=(await this.store.pool.query("SELECT id,ciphertext FROM nbd_ai.pending_receipts WHERE state='pending' AND expires_at>now() ORDER BY created_at LIMIT 100")).rows;
  let matched=0;
  for(const row of rows){const result=await this.outbound.delivery(unseal(this.config,row.ciphertext,row.id));if(['recorded','duplicate'].includes(result.status)){await this.store.pool.query("UPDATE nbd_ai.pending_receipts SET state='matched',matched_at=now() WHERE id=$1",[row.id]);matched++;}}
  await this.store.pool.query('DELETE FROM nbd_ai.pending_receipts WHERE expires_at<=now()');
  return {examined:rows.length,matched};
 }
}
module.exports={DurableReceipts};
