"use strict";
const { fault }=require("../config.cjs");
const { verifyMeta }=require("../security.cjs");
const { normalize }=require("../meta.cjs");
function parseSignedMeta(config,{channel,raw,signature},now=Date.now()) {
  if (!["whatsapp","instagram","messenger"].includes(channel)) throw fault("SOCIAL_CHANNEL_NOT_ALLOWED",403);
  if (!Buffer.isBuffer(raw) || !raw.length || raw.length>65536) throw fault("SOCIAL_PAYLOAD_LIMIT",413);
  const secret=config.meta?.[channel]?.appSecret;
  if(typeof secret!=="string" || secret.length<32)throw fault("SOCIAL_APP_NOT_PROVISIONED",403);
  if(channel==="whatsapp" && (typeof config.meta.whatsapp.businessAccountId!=="string" || !/^\d{5,30}$/.test(config.meta.whatsapp.businessAccountId)))throw fault("WHATSAPP_BUSINESS_BINDING_REQUIRED",403);
  if(!verifyMeta(raw,signature,secret))throw fault("INVALID_META_SIGNATURE",401);
  let body;try{body=JSON.parse(raw.toString("utf8"));}catch{throw fault("INVALID_SOCIAL_JSON");}
  // Existing official envelope normalization enforces the channel object,
  // account ID, sender/recipient binding, allowlisted subject and event limits.
  return normalize(config,channel,body,now);
}
async function admitSignedMeta(service,input,now) {
  const events=parseSignedMeta(service.config,input,now);
  const results=[];
  for(const e of events)results.push(await service.admit(e,"signed_provider"));
  return {admitted:results.length,events:results,actualMessaging:false};
}
module.exports={parseSignedMeta,admitSignedMeta,parseSignedSocial:parseSignedMeta,admitSignedSocial:admitSignedMeta};
