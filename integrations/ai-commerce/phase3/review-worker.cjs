"use strict";
// Review-only durable consumer. No model, approval, transport or activation API.
class ReviewWorker {
 constructor(operator,receipts){this.operator=operator;this.receipts=receipts;this.busy=false;}
 async tick(){
  if(this.busy)return {busy:true};this.busy=true;
  try{
   await this.receipts.reconcile();const store=this.operator.store;
   const rows=(await store.pool.query("SELECT id FROM nbd_ai.inbox WHERE kind='text' AND status='pending' AND available_at<=now() AND expires_at>now() AND attempts<3 ORDER BY sequence LIMIT 5")).rows;
   let prepared=0;for(const row of rows){try{await this.operator.buildDraft(row.id);prepared++;}catch{
    await store.pool.query("UPDATE nbd_ai.inbox SET attempts=attempts+1,status=CASE WHEN attempts+1>=3 THEN 'dead' ELSE 'pending' END,available_at=now()+interval '10 seconds' WHERE id=$1 AND status='pending'",[row.id]);
   }}return {prepared};
  }finally{this.busy=false;}
 }
}
module.exports={ReviewWorker};
