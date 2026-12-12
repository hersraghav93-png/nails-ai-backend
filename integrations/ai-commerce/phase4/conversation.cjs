'use strict';
const crypto=require('node:crypto');
const {Intelligence,PublicFacts}=require('../phase3b/intelligence.cjs');
const {classify}=require('../operator-phase3/fallback.cjs');
const {fault}=require('../config.cjs');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
// Session-scoped context comes from encrypted, server-owned history. Never from
// a browser transcript, claimed customer ID, or another platform's history.
function explicitLanguage(text){
 const match=text.match(/\b(?:answer|speak|reply|respond|continue|switch|please|only)\s+(?:(?:in|to)\s+)?(english|hinglish|hindi)\b|\b(english|hinglish|hindi)\s+(?:please|mein|only)\b|^(english|hinglish|hindi)[. !]*$/i);
 if(/हिंदी में|हिन्दी में/u.test(text))return 'hi';
 return match?({english:'en',hinglish:'hinglish',hindi:'hi'})[(match[1]||match[2]||match[3]).toLowerCase()]:null;
}
const care={
 removal:[
  'Are you using adhesive tabs or nail glue? Follow the removal instructions for that adhesive. Never pry or pull the set off. If it resists, stop and ask Divya for help.',
  'आपने टैब लगाए थे या नेल ग्लू? उसी के निर्देशों के अनुसार सेट हटाएँ। खींचें नहीं। अगर आसानी से न उतरे तो रुकें और दिव्या से पूछें।',
  'Tabs use kiye the ya nail glue? Usi adhesive ke removal steps follow karein. Nails ko kheenchna nahi hai. Agar set easily na nikle toh ruk kar Divya se poochhein.'],
 care:[
  'Avoid prolonged water exposure just after applying your set. After gentle removal, dry the pieces and store them in their box.',
  'लगाने के तुरंत बाद ज़्यादा पानी से बचें। धीरे से उतारने के बाद नेल्स को सुखाकर उनके डिब्बे में रखें।',
  'Apply karne ke turant baad zyada paani se bachein. Gently remove karne ke baad nails ko dry karke box mein rakhein.'],
 reuse:[
  'You may be able to wear the set again. It depends on the adhesive, removal and care. Check each piece for damage before reapplying.',
  'सेट दोबारा पहनना संभव है। यह ग्लू, उतारने के तरीके और देखभाल पर निर्भर करता है। लगाने से पहले हर नेल जाँच लें।',
  'Set dobara pehen sakti hain. Reuse adhesive, removal aur care par depend karta hai. Lagane se pehle har nail check karein.'],
 sizing:[
  'Measure all ten nails separately at their widest point with flexible tape. Send widths in mm, thumb to pinky, for each hand.',
  'दोनों हाथों के सभी दस नाखूनों का सबसे चौड़ा हिस्सा लचीले टेप से मापें। अंगूठे से छोटी उंगली तक चौड़ाई mm में भेजें।',
  'Dono hands ke saare 10 nails ka widest part flexible tape se measure karein. Thumb se pinky tak widths mm mein bhejein.']
};
function careTurn(text,last,language){
 const t=text.toLowerCase();
 const intent=/reuse|re-use|again|dobara|दोबारा|फिर से/.test(t)?'reuse':
 /remov|take .*off|utar|nikaal|nikal|हटा|उतार|निकाल|stuck|resists/.test(t)||last?.intent==='removal'&&/tabs?|glue|ग्लू|टैब/.test(t)?'removal':
 /care|store them|water|देखभाल|पानी|sambhal/.test(t)?'care':
 last?.intent==='sizing'&&/both hands|all ten|dono|दोनों|millimet|mm\b/.test(t)?'sizing':null;
 if(!intent)return;
 return {intent,body:care[intent][{en:0,hi:1,hinglish:2}[language]],source:'NBD sizing and supplied adhesive guidance'};
}
class ConversationIntelligence {
 constructor(config,{facts,history=async()=>[]}={}){this.config=config;this.facts=facts||new PublicFacts(config);if(!(this.facts instanceof PublicFacts))throw fault('TRUSTED_PUBLIC_FACTS_REQUIRED',503);this.history=history;}
 async reply(input){
  const previous=(await this.history(input)).slice(-12),last=previous.filter(m=>m.draft).at(-1)?.draft;
  let text=input.text,selection=classify(text),language=selection.language;
  const skus=[...new Set([...(last?.products||[]).map(p=>p.sku),...(last?.claims||[]).map(c=>c.sku)].filter(Boolean))];
  const priorSku=skus.length===1?skus[0]:null;
  const refersToProduct=['product','welcome'].includes(selection.intent)&&!/[A-Z]{2,10}-\d{2,8}/i.test(text)&&/\b(it|this|that|iska|iski|yeh|ye|available|price)\b|इसकी|इसका|यह/u.test(text.toLowerCase())&&/price|cost|available|stock|kitna|kitne|कीमत|दाम|उपलब्ध/u.test(text.toLowerCase());
  if(priorSku&&refersToProduct)text+=' '+priorSku;
  const preference=explicitLanguage(input.text)||last?.preference||null;
  language=preference||(/^(price|available|cost|stock|size)[ ?.!]*$/i.test(input.text.trim())&&last?.language)||language;
  const home=/at[- ]home|home (?:service|visit|appointment)|come (?:to|at) (?:my|our) (?:home|house)|ghar (?:par|pe)|घर (?:पर|पे)/u.test(text.toLowerCase())&&!/application|apply|लगाने|lagan[ae]|remove/u.test(text.toLowerCase());
  // Body, claims and cards must use one verified snapshot per kind per turn,
  // even with a zero-TTL source or an invalidation while a request is pending.
  const snapshots=new Map(),turnFacts={load:kind=>{if(!snapshots.has(kind))snapshots.set(kind,this.facts.load(kind));return snapshots.get(kind);}};
  const core=new Intelligence(this.config,{facts:turnFacts});let result=await core.reply({...input,text:home?(language==='hi'?'बुकिंग अनुरोध':language==='hinglish'?'booking chahiye':'booking request'):text},language);
  result={...result,preference};
  const guidance=careTurn(text,last,language);
  if(guidance&&!result.requiresHuman&&['application','welcome','reuse','sizing'].includes(result.intent))result={...result,...guidance};
  const preferenceFollowup=last?.intent==='clarify'&&text.length<120&&/daily|everyday|work|office|party|occasion|wedding|bridal|shaadi|रोज़|शादी|पार्टी/u.test(text.toLowerCase());
  const recommend=!guidance&&(preferenceFollowup||/recommend|show|browse|suggest|designs|shopping|collection|dikha|dikhao|suggestion|दिखा|डिज़ाइन|कलेक्शन/u.test(text.toLowerCase()))&&!/custom|reference|कस्टम/u.test(text.toLowerCase());
  const clarify=/not sure|confused|don'?t know|pata nahi|samajh nahi|समझ नहीं/u.test(text.toLowerCase());
  if(clarify&&!result.requiresHuman){result={...result,body:language==='hi'?'कोई बात नहीं। यह रोज़ के लिए है या किसी खास मौके के लिए? अपनी पसंद का रंग और लंबाई बताएँ; फिर हम डिज़ाइन या कस्टम सेट देख सकते हैं।':language==='hinglish'?'Koi baat nahi. Daily wear ke liye chahiye ya special occasion? Pasand ka colour aur length batayein; phir designs ya custom set dekh sakte hain.':'Let’s narrow it down together. Is this for everyday wear or a special occasion? Tell me your preferred colour and length, and we can explore designs or a custom set.',intent:'clarify',claims:[],commercialClaims:[],source:'deterministic_clarification',factsDigest:null};}
  if(/unhappy|disappoint|complaint|angry|frustrat|not happy|not helpful|गलत|नाराज़|kharab|pasand nahi/u.test(text.toLowerCase()))result={...result,body:language==='hi'?'आपकी बात समझ रही हूँ। मैं बातचीत टीम के लिए रोक दूँगी ताकि दिव्या आपकी समस्या देख सकें। कृपया समस्या बताएँ; निजी ऑर्डर जानकारी के लिए सुरक्षित पहचान जाँच होगी।':language==='hinglish'?'Aapki concern samajh rahi hoon. Main conversation team ke liye pause karungi taaki Divya help kar sakein. Issue batayein; private order details ke liye secure ownership check hoga.':'I’m sorry this has been frustrating. I’ll pause automated replies so Divya’s team can review your concern. Tell us what happened; private order details will need a secure ownership check.',intent:'human',requiresHuman:true,claims:[],commercialClaims:[],factsDigest:null,source:'deterministic_handover'};
  if(!result.requiresHuman&&!clarify&&skus.length>1&&refersToProduct)result={...result,body:language==='hi'?'कौन-सा डिज़ाइन पूछ रही हैं? उसका नाम या SKU बताएँ ताकि सही कीमत और उपलब्धता जाँच सकूँ।':language==='hinglish'?'Kaunse design ki baat kar rahi hain? Uska naam ya SKU batayein taaki sahi price aur availability check kar sakun.':'Which design do you mean? Please share its name or SKU so I can check the right price and availability.',intent:'clarify',claims:[],factsDigest:null,source:'deterministic_product_clarification'};
  const bookingFollowup=last?.intent==='booking'&&selection.intent==='welcome'&&text.length<100&&/delhi|noida|gurgaon|gurugram|tomorrow|evening|morning|today|kal|shaam|दिल्ली|नोएडा|कल|शाम/u.test(text.toLowerCase());
  if(!result.requiresHuman&&!clarify&&(home||bookingFollowup))result={...result,body:language==='hi'?'चुनिंदा दिल्ली NCR क्षेत्रों में घर पर नेल अपॉइंटमेंट के लिए अनुरोध लिया जाता है। अपनी जगह, सेवा और पसंद की तारीख बताएँ। टीम क्षेत्र, किसी यात्रा शुल्क और उपलब्धता की जाँच करके ही अपॉइंटमेंट की पुष्टि करेगी।':language==='hinglish'?'Selected Delhi NCR areas mein at-home nail appointment request kar sakti hain. Apna area, service aur preferred date batayein. Team area, any travel charge aur availability check karke hi appointment confirm karegi.':'At-home nail appointments can be requested in selected Delhi NCR areas. Please share your area, service and preferred date. The team must check coverage, any travel charge and availability before confirming an appointment.',intent:'booking',claims:[],factsDigest:null,source:'database/seeds/004_faqs.sql: FAQ 7,18,24'};
  if(!result.requiresHuman&&!home&&!bookingFollowup&&result.intent!=='clarify'&&(recommend||result.claims.some(c=>c.sku))){
   try{
    const snapshot=await turnFacts.load('catalogue');
    const explicit=text.toUpperCase().match(/\b[A-Z]{2,10}-\d{2,8}\b/)?.[0];
    const category=/wedding|bridal|शादी|shaadi/i.test(text)?/wedding/i:/party|occasion|पार्टी/i.test(text)?/party/i:/daily|everyday|office|work|रोज़/i.test(text)?/casual|work|everyday/i:null;
    let products=snapshot.products.filter(p=>explicit?p.sku===explicit:p.isAvailable&&(!category||category.test(p.categoryName||'')));
    if(!products.length&&!explicit)products=snapshot.products.filter(p=>p.isAvailable);
    products=products.slice(0,explicit?1:3);
    const cards=products.map(p=>({sku:p.sku,name:p.name,imageUrl:p.imageUrl,url:p.url,unitPrice:p.effectivePrice,currency:'INR',available:p.isAvailable}));
    if(recommend&&cards.length){const intro=language==='hi'?'ये सत्यापित कैटलॉग डिज़ाइन देख सकती हैं। रंग, आकार या लंबाई की पसंद बताएँ; कस्टम बदलाव टीम से पुष्टि होंगे।':language==='hinglish'?'Ye verified catalogue designs dekh sakti hain. Colour, shape ya length ki preference batayein; custom changes team confirm karegi.':'Here are a few designs from our verified catalogue. Tell me your preferred colour, shape or length; the team will confirm any custom changes.';
     const tail=language==='hi'?'डिलीवरी शुल्क भुगतान से पहले अलग से पुष्टि होंगे।':language==='hinglish'?'Delivery charges payment se pehle separately confirm honge.':'Delivery charges are confirmed separately before payment.';
     result={...result,body:intro+'\n'+cards.map(p=>`${p.name} (${p.sku}) — ₹${p.unitPrice.toFixed(2)} per set`).join('\n')+'\n'+tail,intent:'recommendation',claims:cards.flatMap(p=>[{kind:'unit_price',sku:p.sku,value:p.unitPrice},{kind:'availability',sku:p.sku,value:p.available}]),source:snapshot.source,factsDigest:hash(snapshot)};
    }
    result={...result,products:cards};
   }catch{result={...result,products:[],body:language==='hi'?'कैटलॉग की जानकारी अभी सत्यापित नहीं हो पा रही। माप और देखभाल के बारे में पूछ सकती हैं या टीम से डिज़ाइन जाँचने को कह सकती हैं।':language==='hinglish'?'Catalogue abhi verify nahi ho pa raha. Sizing aur care ke baare mein pooch sakti hain, ya team se design check karwa sakti hain.':'I can’t verify the catalogue right now. You can still ask me about sizing and care, or ask Divya’s team to check a design.',claims:[],factsDigest:null,source:'backend_unavailable_conservative_fallback'};}
  }
  result={...result,commercialClaims:result.claims,sendAllowed:false,provider:'deterministic',renderer:'divv2-conversation-v2'};delete result.digest;result.digest=hash(result);return freeze(result);
 }
}
module.exports={ConversationIntelligence};
