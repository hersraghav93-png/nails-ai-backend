"use strict";
const crypto=require('node:crypto');
const {getJson}=require('../tools.cjs'),{validate,fault}=require('../config.cjs');
const {fallback,classify}=require('../operator-phase3/fallback.cjs');
const trusted=new WeakSet();
function freeze(v){if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;}
function hash(v){return crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');}
function label(v){if(typeof v!=='string'||!v.trim()||v.length>180||/[\x00-\x1f<>]/.test(v))throw fault('INVALID_BACKEND_FACTS',503);return v;}
function money(v){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>10000000||Math.abs(v*100-Math.round(v*100))>0.00001)throw fault('INVALID_BACKEND_FACTS',503);return v;}
const currency=v=>'₹'+money(v).toFixed(2);
class PublicFacts {
 constructor(config,{fetcher=fetch,ttlMs=15000}={}){this.config=validate(config);this.fetcher=fetcher;this.ttl=Math.min(Math.max(ttlMs,0),15000);this.cache=new Map();this.pending=new Map();this.epoch=0;}
 async load(kind){
  if(!['catalogue','services'].includes(kind))throw fault('FACT_SOURCE_NOT_ALLOWED',403);
  const hit=this.cache.get(kind);if(hit&&Date.now()-hit.at<this.ttl)return hit.value;
  if(this.pending.has(kind))return this.pending.get(kind);
  const epoch=this.epoch;const task=(async()=>{
   const raw=await getJson(this.config,kind==='catalogue'?'/api/products/publication':'/api/services',(url,options)=>this.fetcher(url,{...options,signal:AbortSignal.any([options.signal,AbortSignal.timeout(3500)])}));let value;
   if(kind==='catalogue'){
    if(raw.currency!=='INR'||!Array.isArray(raw.products)||raw.products.length>500||!/^[a-f0-9]{64}$/.test(raw.revision)||!Number.isFinite(Date.parse(raw.verifiedAt))||Math.abs(Date.now()-Date.parse(raw.verifiedAt))>300000)throw fault('INVALID_BACKEND_FACTS',503);
    const seen=new Set(),products=raw.products.map(p=>{
     if(!p||!/^[A-Z]{2,10}-\d{2,8}$/.test(p.sku)||seen.has(p.sku)||!/^[a-z0-9-]{1,160}$/.test(p.slug)||typeof p.isAvailable!=='boolean'||typeof p.isPromoApplied!=='boolean')throw fault('INVALID_BACKEND_FACTS',503);
     const image=p.images?.[0]?.imageUrl;
     // Only owner-published same-site catalogue assets may become customer cards.
     const imageUrl=typeof image==='string'&&/^assets\/[a-zA-Z0-9_./-]+\.(?:webp|png|jpe?g)$/i.test(image)&&!image.includes('..')?'/'+image:null;
     seen.add(p.sku);return {sku:p.sku,name:label(p.name),categoryName:typeof p.categoryName==='string'?label(p.categoryName):null,imageUrl,basePrice:money(p.basePrice),effectivePrice:money(p.effectivePrice),isAvailable:p.isAvailable,isPromoApplied:p.isPromoApplied,url:(this.config.backendOrigin==='https://nailsbydivya-staging-api.onrender.com'?'https://nailsbydivya-staging.pages.dev':'https://nailsbydivya.store')+'/products/'+p.slug+'/'};
    });value={kind,currency:'INR',revision:raw.revision,verifiedAt:raw.verifiedAt,products};
   }else{
    if(!Array.isArray(raw.services)||raw.services.length>100||raw.schedule?.timeZone!=='Asia/Kolkata')throw fault('INVALID_BACKEND_FACTS',503);
    value={kind,currency:'INR',services:raw.services.map(s=>({id:label(s.id),name:label(s.name),effectivePrice:s.effectivePrice===null?null:money(s.effectivePrice)}))};
   }
   value={...value,source:kind==='catalogue'?'backend_publication':'backend_services',fetchedAt:new Date().toISOString()};freeze(value);trusted.add(value);if(epoch===this.epoch)this.cache.set(kind,{at:Date.now(),value});return value;
  })();this.pending.set(kind,task);try{return await task;}finally{if(this.pending.get(kind)===task)this.pending.delete(kind);}
 }
 clear(){this.epoch++;this.cache.clear();this.pending.clear();}
}
const EXTRA={
 en:{application:'Before application, clean and dry your natural nails and check that each press-on fits comfortably. Follow the instructions supplied with your set. For glue or adhesive-tab guidance, ask the team; do not force a poor fit or force nails off.',serviceTail:'These are listed service prices, not confirmed appointment availability. Custom work needs a team quote.',shippingTail:'Delivery is confirmed separately before payment; this is an items price, not the final payable total.',missing:'I could not verify that product right now. Please share its SKU or ask the team to check it.'},
 hi:{application:'लगाने से पहले प्राकृतिक नाखून साफ और सूखे रखें और हर प्रेस-ऑन की फिट जाँचें। अपने सेट के साथ दिए निर्देश मानें। ग्लू या एडहेसिव टैब के लिए टीम से मार्गदर्शन लें; गलत फिट को ज़ोर से न लगाएँ और नाखून ज़बरदस्ती न उतारें।',serviceTail:'ये सूचीबद्ध सेवा मूल्य हैं; अपॉइंटमेंट की उपलब्धता की पुष्टि नहीं हुई है। कस्टम काम के लिए टीम का कोट चाहिए।',shippingTail:'डिलीवरी की पुष्टि भुगतान से पहले अलग होगी; यह सामान का मूल्य है, अंतिम भुगतान नहीं।',missing:'इस प्रोडक्ट की जानकारी अभी सत्यापित नहीं हो पाई। SKU साझा करें या टीम से जाँच करवाएँ।'},
 hinglish:{application:'Lagane se pehle natural nails clean aur dry rakhein aur har press-on ki comfortable fit check karein. Set ke saath diye instructions follow karein. Glue ya adhesive tabs ke liye team se guide lein; galat fit ko force na karein aur nails zabardasti na utarein.',serviceTail:'Ye listed service prices hain; appointment availability confirmed nahi hai. Custom work ke liye team quote chahiye.',shippingTail:'Delivery payment se pehle separately confirm hogi; ye items price hai, final payable total nahi.',missing:'Is product ki details abhi verify nahi ho payi. SKU share karein ya team se check karwayein.'}
};
class Intelligence {
 constructor(config,{facts}={}){this.config=config;this.facts=facts||new PublicFacts(config);}
 async reply(input,preferred){
  if(!input||Object.keys(input).some(k=>!['channel','accountId','subjectId','text'].includes(k))||typeof input.text!=='string'||input.text.length>4000||!this.config.testBindings.some(b=>b.channel===input.channel&&b.accountId===input.accountId&&b.subjectId===input.subjectId))throw fault('UNAPPROVED_TEST_BINDING',403);
  const selection=classify(input.text);let {intent,language}=selection;if(['en','hi','hinglish'].includes(preferred))language=preferred;
  if(/\b(apply|application|adhesive|glue|tabs)\b|लगाएँ|लगाएं|लगाने|lagan[ae]|kaise lag|लगाऊ|lagau/u.test(input.text.toLowerCase())&&!['stop','human','offers','order'].includes(intent))intent='application';
  if(/सेवा|सर्विस|सेवाएँ/u.test(input.text)&&!['stop','human','offers','order'].includes(intent))intent='booking';
  const simple=intent==='application'?null:fallback(input.text,{intent,language});
  let body=simple?.body||EXTRA[language].application,claims=[],source=simple?.source||'database/seeds/004_faqs.sql; supplied-set application guidance',factsDigest=null;
  try{
   if(['product','offers'].includes(intent)){
    const sku=input.text.toUpperCase().match(/\b[A-Z]{2,10}-\d{2,8}\b/)?.[0];
    if(sku){const snapshot=await this.facts.load('catalogue');if(!trusted.has(snapshot))throw fault('UNTRUSTED_FACT_SOURCE');
     const p=snapshot.products.find(p=>p.sku===sku);
     if(!p)body=EXTRA[language].missing;
     else{const availability=language==='hi'?(p.isAvailable?'ऑर्डर के लिए उपलब्ध':'अभी उपलब्ध नहीं'):language==='hinglish'?(p.isAvailable?'order ke liye available':'abhi unavailable'):(p.isAvailable?'Available to order':'Currently unavailable');
      body=(intent==='offers'?simple.body+'\n\n':'')+`${p.name} (${p.sku}): ${currency(p.effectivePrice)} ${language==='hi'?'प्रति सेट':'per set'}. ${availability}. ${EXTRA[language].shippingTail}\n${p.url}`;
      claims=[{kind:'unit_price',sku:p.sku,value:p.effectivePrice},{kind:'availability',sku:p.sku,value:p.isAvailable}];factsDigest=hash(snapshot);source=snapshot.source;
     }
    }
   }else if(intent==='booking'&&/\b(service|price|cost|gel|overlay|polish)\b|सेवा|कीमत|दाम|सेवाएँ/u.test(input.text.toLowerCase())){
    const snapshot=await this.facts.load('services');if(!trusted.has(snapshot))throw fault('UNTRUSTED_FACT_SOURCE');
    body=snapshot.services.map(s=>{if(s.effectivePrice!==null)claims.push({kind:'service_price',id:s.id,value:s.effectivePrice});return `${s.name}: ${s.effectivePrice===null?(language==='hi'?'टीम से कोट':'team quote'):(language==='hi'?currency(s.effectivePrice)+' से शुरू':'from '+currency(s.effectivePrice))}`;}).join('\n')+'\n'+EXTRA[language].serviceTail;
    factsDigest=hash(snapshot);source=snapshot.source;
   }
  }catch{body=intent==='product'?EXTRA[language].missing:simple.body;claims=[];factsDigest=null;source='backend_unavailable_conservative_fallback';}
  const result={renderer:'divv2-core-v1',disclosure:simple?.disclosure||{en:'NBD automated assistant',hi:'NBD स्वचालित सहायक',hinglish:'NBD automated assistant'}[language],body,intent,language,claims,commercialClaims:claims,source,factsDigest,requiresHuman:['stop','human','order'].includes(intent),sendAllowed:false};
  result.digest=hash(result);return freeze(result);
 }
 async revalidate(input,candidate){this.facts.clear();const current=await this.reply(input);if(!candidate||candidate.body!==current.body||JSON.stringify(candidate.claims)!==JSON.stringify(current.claims))throw fault('COMMERCIAL_FACTS_CHANGED',409);return current;}
}
module.exports={Intelligence,PublicFacts};
