"use strict";
const {validateAction}=require('../actions.cjs'),{infer}=require('../inference.cjs'),{classify}=require('../operator-phase3/fallback.cjs'),{assessReadiness}=require('../auth-phase3/protocol.cjs');
const {fault}=require('../config.cjs');
function deterministicAction(message){const c=classify(message);const type={product:'product',booking:'services',offers:'coupon_policy',human:'human',stop:'human',order:'human'}[c.intent]||'catalogue';const sku=message.toUpperCase().match(/\b[A-Z]{2,10}-\d{2,8}\b/)?.[0]||'';return validateAction({type:type==='product'&&!sku?'catalogue':type,sku:type==='product'?sku:'',quantity:1});}
class Planner {
 readiness(){return {provider:assessReadiness({}),transport:'disabled',credentialsDiscovered:false,billing:'not_attached',fallback:'deterministic',simulator:'existing AppContainer/Hermes inference test harness'};}
 async plan({message,provider,...context}){
  if(typeof message!=='string'||message.length>4000)throw fault('INVALID_MESSAGE');
  if(!provider)return {action:deterministicAction(message),inferenceInvoked:false,simulated:false};
  if(process.env.NODE_ENV!=='test'||provider.simulated!==true)throw fault('LIVE_INFERENCE_NOT_APPROVED',403);
  return infer({...context,message,provider});
 }
}
module.exports={Planner,deterministicAction};
