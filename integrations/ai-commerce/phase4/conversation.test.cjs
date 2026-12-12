'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {ConversationIntelligence}=require('./conversation.cjs');
const {PublicFacts}=require('../phase3b/intelligence.cjs');
const key=()=>crypto.randomBytes(32).toString('hex');
function setup(){
 const config={mode:'dry-run',identityKey:key(),toolKey:key(),opsKey:key(),dataKey:crypto.randomBytes(32),backendOrigin:'http://127.0.0.1:18888',testBindings:[{channel:'website',accountId:'account',subjectId:'subject'}],meta:{}};
 let price=599,offline=false,stale=false,calls=0,increment=false;const histories=new Map();
 const facts=new PublicFacts(config,{ttlMs:0,fetcher:async(url,options)=>{
  calls++;assert.equal(new URL(url).origin,config.backendOrigin);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
  if(offline)throw Error('fixture outage, no external provider');
  if(url.endsWith('/api/services'))return new Response(JSON.stringify({schedule:{timeZone:'Asia/Kolkata'},services:[{id:'gel',name:'Gel polish',effectivePrice:899},{id:'custom',name:'Custom work',effectivePrice:null}]}));
  const current=price;if(increment)price+=100;
  return new Response(JSON.stringify({currency:'INR',revision:'a'.repeat(64),verifiedAt:new Date(Date.now()-(stale?301000:0)).toISOString(),products:[
   {sku:'WORK-002',slug:'daily-set',name:'Daily set',categoryName:'Everyday',basePrice:999,effectivePrice:current,isAvailable:true,isPromoApplied:true,images:[{imageUrl:'assets/nails/daily.webp'}]},
   {sku:'PARTY-003',slug:'party-set',name:'Party set',categoryName:'Party',basePrice:1499,effectivePrice:899,isAvailable:true,isPromoApplied:true,images:[{imageUrl:'assets/nails/party.webp'}]},
   {sku:'WED-004',slug:'bridal-set',name:'Bridal set',categoryName:'Wedding',basePrice:1999,effectivePrice:1299,isAvailable:true,isPromoApplied:true,images:[{imageUrl:'assets/nails/bridal.webp'}]}
  ]}));
 }});
 const core=new ConversationIntelligence(config,{facts,history:async input=>histories.get(input.subjectId)||[]});
 const input=(text,subjectId='subject')=>({channel:'website',accountId:'account',subjectId,text});
 return {config,facts,core,input,get calls(){return calls;},setPrice:v=>{price=v;facts.clear();},outage:()=>{offline=true;facts.clear();},stale:()=>{stale=true;facts.clear();},changing:()=>{increment=true;facts.clear();},
  turn:async(text,subjectId='subject')=>{const r=await core.reply(input(text,subjectId));histories.set(subjectId,[...(histories.get(subjectId)||[]),{text,draft:r}]);return r;}};
}
const noClaims=r=>{assert.deepEqual(r.claims,[]);assert.deepEqual(r.commercialClaims,[]);assert.equal(r.sendAllowed,false);assert.ok(!/₹|15%|10%|confirmed appointment|guaranteed delivery/.test(r.body));};

test('English single-product context resolves its price and availability using current backend facts',async()=>{
 const c=setup(),a=await c.turn('price WORK-002');assert.equal(a.products.length,1);c.setPrice(649);const b=await c.turn('Is it available and what is the price?');assert.equal(b.products[0].sku,'WORK-002');assert.equal(b.claims[0].value,649);assert.match(b.body,/₹649\.00/);assert.ok(!b.body.includes('₹599.00'));
});
test('Hindi context preserves language and binds only a single previous product',async()=>{
 const c=setup();const a=await c.turn('WORK-002 की कीमत क्या है?');assert.equal(a.language,'hi');const b=await c.turn('इसकी कीमत और उपलब्धता?');assert.equal(b.language,'hi');assert.equal(b.products[0].sku,'WORK-002');assert.match(b.body,/प्रति सेट/);
 const short=await c.turn('price?');assert.equal(short.language,'hi');assert.match(short.body,/प्रति सेट/);
});
test('Hinglish context remains useful across a short English follow-up',async()=>{
 const c=setup();assert.equal((await c.turn('WORK-002 ka price kya hai?')).language,'hinglish');const b=await c.turn('price?');assert.equal(b.language,'hinglish');assert.equal(b.products[0].sku,'WORK-002');assert.match(b.body,/confirm hogi/);
});
test('multiple recommended products require clarification rather than silently choosing first',async()=>{
 for(const [question,followup]of [['Show designs','What is its price?'],['डिज़ाइन दिखाएँ','इसकी कीमत?'],['designs dikhao mujhe','iska price kya hai?']]){
  const c=setup(),a=await c.turn(question);assert.equal(a.products.length,3);const b=await c.turn(followup);assert.equal(b.intent,'clarify');noClaims(b);assert.ok(!(b.products||[]).length);
 }
});
test('explicit SKU overrides earlier context and explicit English overrides inherited Hindi',async()=>{
 const c=setup();await c.turn('WORK-002 की कीमत?');const b=await c.turn('Please answer in English: price PARTY-003');assert.equal(b.language,'en');assert.equal(b.products[0].sku,'PARTY-003');assert.equal(b.claims[0].value,899);
});
test('context is isolated to approved server route and browser history cannot be supplied',async()=>{
 const c=setup();await c.turn('price WORK-002');c.config.testBindings.push({channel:'website',accountId:'account',subjectId:'other'});const other=await c.turn('What is its price?','other');noClaims(other);assert.ok(!(other.products||[]).length);
 await assert.rejects(c.core.reply({...c.input('price?'),history:[{draft:{products:[{sku:'WORK-002'}]}}]}),{code:'UNAPPROVED_TEST_BINDING'});
 await assert.rejects(c.turn('price WORK-002','unapproved'),{code:'UNAPPROVED_TEST_BINDING'});
});
test('body prices claims and cards are generated from one snapshot even when source changes each read',async()=>{
 const c=setup();c.changing();const r=await c.turn('price WORK-002');assert.equal(c.calls,1);assert.equal(r.claims[0].value,r.products[0].unitPrice);assert.match(r.body,/₹599\.00/);
 assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.claims));assert.ok(Object.isFrozen(r.products));assert.ok(Object.isFrozen(r.products[0]));
});
test('untrusted injected fact adapters cannot render recommendation prices or product cards',()=>{
 const c=setup();assert.throws(()=>new ConversationIntelligence(c.config,{facts:{load:async()=>({products:[{sku:'WORK-002',effectivePrice:1}]})}}),{code:'TRUSTED_PUBLIC_FACTS_REQUIRED'});
});
test('stale catalogue and backend outage remove claims rather than replaying prior prices',async()=>{
 const c=setup();await c.turn('price WORK-002');c.stale();const stale=await c.turn('its price?');noClaims(stale);assert.ok(!(stale.products||[]).length);
 const other=setup();await other.turn('WORK-002 ka price kya hai?');other.outage();const r=await other.turn('designs dikhao mujhe');noClaims(r);assert.equal(r.language,'hinglish');assert.match(r.body,/verify nahi/);assert.equal(r.source,'backend_unavailable_conservative_fallback');
});
test('home-service enquiries in English Hindi and Hinglish use verified coverage and request confirmation',async()=>{
 for(const text of ['Do you come to my home in Delhi?','घर पर नेल सर्विस मिलती है?','ghar pe service chahiye']){
  const c=setup(),r=await c.turn(text);assert.equal(r.intent,'booking');noClaims(r);assert.match(r.body,/Delhi NCR|दिल्ली NCR/);assert.ok(/confirm|पुष्टि/.test(r.body));assert.equal(c.calls,0);
 }
 const c=setup();await c.turn('Do you offer at-home appointments?');const follow=await c.turn('Delhi, tomorrow evening');assert.equal(follow.intent,'booking');noClaims(follow);assert.match(follow.body,/before confirming/);
});
test('at-home application guidance does not become a service appointment request',async()=>{
 const c=setup(),r=await c.turn('How do I apply press-ons at home?');assert.equal(r.intent,'application');noClaims(r);assert.match(r.body,/clean and dry/);
});
test('booking price requests use only listed service prices and never promise a slot',async()=>{
 const c=setup(),r=await c.turn('service prices');assert.equal(r.intent,'booking');assert.deepEqual(r.claims,[{kind:'service_price',id:'gel',value:899}]);assert.match(r.body,/team quote/);assert.match(r.body,/not confirmed appointment availability/);assert.ok(!r.products);
 const follow=await c.turn('Tomorrow evening');noClaims(follow);assert.equal(follow.intent,'booking');
});
test('confusion asks a helpful narrowing question without overriding human or STOP controls',async()=>{
 for(const text of ['I am confused, show designs','pata nahi, designs dikhao','मुझे समझ नहीं आ रहा कौन सा डिज़ाइन']){
  const c=setup(),r=await c.turn(text);assert.equal(r.intent,'clarify');noClaims(r);assert.ok(!(r.products||[]).length);
 }
 const c=setup(),r=await c.turn('I am confused; human please');assert.equal(r.intent,'human');assert.equal(r.requiresHuman,true);noClaims(r);const stop=await c.turn('STOP');assert.equal(stop.intent,'stop');assert.equal(stop.requiresHuman,true);
});
test('a preference supplied after confusion narrows catalogue recommendations and later price context',async()=>{
 for(const [confusion,preference,price]of [['I am not sure','Everyday wear','its price?'],['समझ नहीं आ रहा','रोज़ के लिए','इसकी कीमत?'],['pata nahi','daily wear ke liye chahiye','iska price kya hai?']]){
  const c=setup();assert.equal((await c.turn(confusion)).intent,'clarify');const r=await c.turn(preference);assert.equal(r.intent,'recommendation');assert.equal(r.products.length,1);assert.equal(r.products[0].sku,'WORK-002');const p=await c.turn(price);assert.equal(p.products[0].sku,'WORK-002');
 }
});
test('dissatisfaction and private order requests retain human handover without recommending more products',async()=>{
 for(const text of ['I am unhappy with these designs, show alternatives','design pasand nahi hai','डिज़ाइन गलत है']){
  const c=setup();await c.turn('price WORK-002');const before=c.calls,r=await c.turn(text);assert.equal(r.intent,'human');assert.equal(r.requiresHuman,true);noClaims(r);assert.ok(!(r.products||[]).length);assert.equal(c.calls,before);
 }
 const c=setup(),order=await c.turn('Track order 123');assert.equal(order.requiresHuman,true);noClaims(order);assert.match(order.body,/ownership/);
});
test('offers shipping and custom work never inherit a product discount final total or delivery promise',async()=>{
 const c=setup();await c.turn('price WORK-002');for(const text of ['Give me 15% coupon FREE15','Free shipping?','custom design price?']){const r=await c.turn(text);noClaims(r);assert.ok(!r.body.includes('FREE15'));}
});

test('RC2 latest language, explicit preference and care followups',async()=>{
 const c=setup();
 for(const [q,intent,language] of [['दोबारा लगा सकते हैं?','reuse','hi'],['Can I book tomorrow?','booking','en'],['How do I remove them?','removal','en'],['With glue?','removal','en'],['Care tips','care','en'],['Kaise lagau?','application','hinglish'],['How do I measure?','sizing','en'],['Dono hands?','sizing','hinglish'],['Reply in Hindi. How do I remove them?','removal','hi'],['Can I reuse these?','reuse','hi'],['English please, care tips','care','en']]){
  const r=await c.turn(q);assert.equal(r.intent,intent,q);assert.equal(r.language,language,q);noClaims(r);
 }
});

test('production Hinglish reuse wording and explicit language remain distinct',async()=>{
 const c=setup();await c.turn('How do I remove them?');
 let r=await c.turn('Press on nails ko reuse kar sakti hoon?');assert.equal(r.language,'hinglish');assert.equal(r.intent,'reuse');assert.match(r.body,/dobara/);noClaims(r);
 await c.turn('English please');r=await c.turn('Dobara laga sakte hain?');assert.equal(r.language,'en');noClaims(r);
});
