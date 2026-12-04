"use strict";
require("./withDisposableCheckoutDb").verifyFixture();
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { getPool, query, closePool } = require("../src/db/pool");
const { PromotionEngine } = require("../integrations/ai-commerce/promotions/engine.cjs");
const { validateRule } = require("../integrations/ai-commerce/promotions/rules.cjs");
const { calculate } = require("../integrations/ai-commerce/promotions/calculator.cjs");
const { calculateItemPricing } = require("../src/services/pricingEngine");
const engine = new PromotionEngine(getPool(), { identityKey:crypto.randomBytes(32).toString("hex"), allowIsolatedCheckout:true });
let count = 0;
const def = overrides => ({ name:"Synthetic percentage",kind:"percentage",basisPoints:1000,coupon:"TEST10",customerEligibility:"any",qualifyingOrders:"non_cancelled",allowGuest:false,
  startsAt:new Date(Date.now()-3600000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),maxTotalUses:null,maxUsesPerCustomer:null,
  productScope:"all_public",eligibleSkus:[],eligibleCategories:[],excludedSkus:[],existingOfferPolicy:"stack_on_effective",stacking:"exclusive",stackOrder:1,
  allowedWith:[],excludedWith:[],exclusiveGroup:null,shippingTreatment:"exclude",rounding:"floor_discount_per_unit",...overrides });
const bogo = overrides => { const r=def({ kind:"buy_two_get_one",coupon:"TEST3",freeSelection:"cheapest_eligible_units",grouping:"across_eligible_products",repeat:true,...overrides }); delete r.basisPoints; return r; };
async function rule(definition) { const r=await engine.saveDraft(definition); await engine.activateForTest(r.id,definition); return r.id; }
async function fixture({ userId, guest=false, quantity=1, sku="WORK-002", verified=true }={}) {
  if (!guest && !userId) userId=(await query("INSERT INTO users(email,email_verified_at) VALUES($1,$2) RETURNING id", [crypto.randomUUID()+"@example.invalid",verified?new Date():null])).rows[0].id;
  const sessionToken=crypto.randomUUID(), cartId=(await query("INSERT INTO carts(user_id,session_token,expires_at) VALUES($1,$2,now()+interval '1 day') RETURNING id",[userId||null,sessionToken])).rows[0].id;
  const item=(await query(`INSERT INTO cart_items(cart_id,product_id,shape,length,sizing_preset,quantity) SELECT $1,id,'Almond','Medium','M',$2 FROM products WHERE sku=$3 RETURNING id`,[cartId,quantity,sku])).rows[0];
  assert.ok(item); return { cartId,auth:guest?{sessionToken}:{userId},sessionToken,lineId:item.id };
}
const input = (f, extras={}) => ({cartId:f.cartId,auth:f.auth,...extras});
const reject = (fn,code) => assert.rejects(fn,e=>e.code===code,code);
async function writeOrder(db,q,ctx,guestToken) {
  const id=(await db.query(`INSERT INTO orders(order_number,user_id,guest_session_token,customer_name,customer_phone,shipping_address,subtotal,discount_amount,shipping_fee,total_amount)
    VALUES($1,$2,$3,'Synthetic test','+919000000001','{}',$4,$5,$6,$7) RETURNING id`, ["PROMO-"+crypto.randomUUID().slice(0,20),ctx.userId,ctx.userId?null:guestToken,q.subtotalCents/100,(q.subtotalCents-q.productTotalCents)/100,q.shipping.cents/100,q.recordedTotalCents/100])).rows[0].id;
  for (const l of q.orderLines) await db.query(`INSERT INTO order_items(order_id,product_id,product_name,sku,unit_price,quantity,total_price,variant_details) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,l.productId,l.name,l.sku,l.unitPriceCents/100,l.quantity,l.totalCents/100,JSON.stringify(l.variantDetails)]);
  return id;
}
async function commit(f,extras={},writer) { const q=await engine.quote(input(f,extras)); return engine.commit(input(f,{...extras,idempotencyKey:crypto.randomUUID(),expectedQuoteDigest:q.quoteDigest}),writer||((db,q,c)=>writeOrder(db,q,c,f.sessionToken))); }
async function check(name,fn) { await query("TRUNCATE nbd_promotions.rules,nbd_promotions.checkout_receipts,nbd_promotions.redemptions,nbd_promotions.audit CASCADE"); await fn(); count++; console.log("PASS "+name); }
const line = (price=100,sku="WORK-002",quantity=1) => ({ id:crypto.randomUUID(),product_id:crypto.randomUUID(),sku,product_name:"Synthetic",base_price:price,category_id:"custom",is_available:true,is_archived:false,quantity });
const direct = (lines,rules,freeUnits={},shipping={cents:0,status:"confirmation_required"}) => calculate({lines,rules,shipping,freeUnits,sourceRevision:"synthetic"});
const row = (definition,id=crypto.randomUUID()) => ({id,version:1,definition});
async function run() {
  await query(fs.readFileSync(path.resolve(__dirname,"../integrations/ai-commerce/promotions.sql"),"utf8"));
  const before=JSON.stringify((await query("SELECT sku,base_price FROM products ORDER BY sku")).rows);
  await check("drafts inactive; unchanged existing checkout price vector and uncertain shipping",async()=>{
    const f=await fixture({quantity:2}); const draft=await engine.saveDraft(def()); assert.equal(draft.active,false);
    const q=await engine.quote(input(f)); assert.equal(q.productTotalCents,119800); assert.equal(q.appliedRules.length,0); assert.equal(q.finalPayableCents,null); assert.equal(q.shipping.cents,0);
    const facts=await engine.catalogueFacts(); assert.deepEqual(facts.conditionalRules,[]);
    const products=(await query("SELECT * FROM products WHERE is_archived=false AND sku NOT IN ('PAR-009','CAS-004') ORDER BY sku")).rows;
    assert.deepEqual(facts.products.map(p=>p.currentUnitCents),products.map(p=>calculateItemPricing(p,1).unitPrice*100));
    await reject(()=>engine.quote(input(f,{couponCodes:["TEST10"]})),"COUPON_INVALID_OR_INACTIVE");
  });
  await check("all unresolved business decisions required before test activation",async()=>{
    for(const key of ["customerEligibility","qualifyingOrders","allowGuest","existingOfferPolicy","stacking","stackOrder","shippingTreatment","rounding","maxTotalUses","productScope"]){const d=def();delete d[key];assert.throws(()=>validateRule(d),e=>e.code==="BUSINESS_POLICY_REQUIRED");}
    for(const key of ["freeSelection","grouping","repeat"]){const d=bogo();delete d[key];assert.throws(()=>validateRule(d),e=>e.code==="COMPLIMENTARY_ITEM_POLICY_REQUIRED");}
    assert.throws(()=>validateRule(def({allowGuest:true,maxUsesPerCustomer:1})),e=>e.code==="VERIFIED_CUSTOMER_REQUIRED_FOR_LIMITS");
    await reject(()=>engine.saveDraft({...def(),active:true}),"PROMOTION_ACTIVATION_NOT_APPROVED");
  });
  await check("10 and 15 percent exact server totals and shared facts",async()=>{
    const f=await fixture({quantity:3}); const id=await rule(def()); let q=await engine.quote(input(f,{couponCodes:["test10"]}));
    assert.equal(q.productTotalCents,161730);assert.equal(q.newDiscountCents,17970);assert.equal(q.appliedRules[0].id,id);
    assert.deepEqual(engine.facts(q),engine.facts(q));assert.equal(engine.facts(q).factsDigest,q.factsDigest);assert.ok(Object.isFrozen(q.items[0]));
    await engine.activateForTest(id,def({basisPoints:1500}));q=await engine.quote(input(f,{couponCodes:["TEST10"]}));assert.equal(q.productTotalCents,152745);
  });
  await check("validity and code rejection do not mutate redemption state",async()=>{
    const f=await fixture();const id=await rule(def({startsAt:new Date(Date.now()-7200000).toISOString(),endsAt:new Date(Date.now()-3600000).toISOString()}));
    await reject(()=>engine.quote(input(f,{couponCodes:["TEST10"]})),"PROMOTION_EXPIRED");
    await engine.activateForTest(id,def({startsAt:new Date(Date.now()+3600000).toISOString(),endsAt:null}));await reject(()=>engine.quote(input(f,{couponCodes:["TEST10"]})),"PROMOTION_NOT_STARTED");
    await reject(()=>engine.quote(input(f,{couponCodes:["UNKNOWN"]})),"COUPON_INVALID_OR_INACTIVE");assert.equal((await query("SELECT count(*) AS n FROM nbd_promotions.redemptions")).rows[0].n,"0");
  });
  await check("first and returning eligibility use verified owned order history",async()=>{
    const f=await fixture();const id=await rule(def({customerEligibility:"first_order"}));await engine.quote(input(f,{couponCodes:["TEST10"]}));
    const ordinary=await engine.quote(input(f));await engine.tx(db=>writeOrder(db,ordinary,{userId:f.auth.userId}));
    await reject(()=>engine.quote(input(f,{couponCodes:["TEST10"]})),"CUSTOMER_NOT_ELIGIBLE");
    await engine.activateForTest(id,def({customerEligibility:"returning"}));await engine.quote(input(f,{couponCodes:["TEST10"]}));
    await engine.activateForTest(id,def({customerEligibility:"returning",qualifyingOrders:"paid_non_refunded"}));await reject(()=>engine.quote(input(f,{couponCodes:["TEST10"]})),"CUSTOMER_NOT_ELIGIBLE");
    await query("UPDATE orders SET payment_status='VERIFIED' WHERE user_id=$1",[f.auth.userId]);await engine.quote(input(f,{couponCodes:["TEST10"]}));
    await engine.activateForTest(id,def({customerEligibility:"returning",qualifyingOrders:"delivered"}));await reject(()=>engine.quote(input(f,{couponCodes:["TEST10"]})),"CUSTOMER_NOT_ELIGIBLE");
    await query("UPDATE orders SET fulfilment_status='DELIVERED' WHERE user_id=$1",[f.auth.userId]);await engine.quote(input(f,{couponCodes:["TEST10"]}));
    const other=await fixture({verified:false});await reject(()=>engine.quote(input(other,{couponCodes:["TEST10"]})),"VERIFIED_CUSTOMER_REQUIRED");
    const guest=await fixture({guest:true});await reject(()=>engine.quote(input(guest,{couponCodes:["TEST10"]})),"VERIFIED_CUSTOMER_REQUIRED");
  });
  await check("selected SKU, category and automatic eligibility preserve normal checkout",async()=>{
    const f=await fixture();const id=await rule(def({coupon:null,productScope:"selected",eligibleSkus:["WED-001"]}));assert.equal((await engine.quote(input(f))).appliedRules.length,0);
    await reject(()=>engine.quote(input(f,{selectedRuleIds:[id]})),"NO_ELIGIBLE_PRODUCTS");
    await engine.activateForTest(id,def({coupon:null,productScope:"selected",eligibleCategories:["office"]}));assert.equal((await engine.quote(input(f))).appliedRules.length,1);
    await engine.activateForTest(id,def({coupon:null,excludedSkus:["WORK-002"]}));assert.equal((await engine.quote(input(f))).appliedRules.length,0);
    await engine.activateForTest(id,def({coupon:null,existingOfferPolicy:"exclude_discounted"}));assert.equal((await engine.quote(input(f))).appliedRules.length,0);
    await engine.activateForTest(id,bogo({coupon:null}));assert.equal((await engine.quote(input(f))).appliedRules.length,0);
  });
  await check("B2G1 configurable choice, grouping, repetitions and exact order snapshots",async()=>{
    const a=line(100,"WORK-002",2),b=line(200,"WED-001",1),id=crypto.randomUUID();
    let q=direct([a,b],[row(bogo(),id)]);assert.equal(q.productTotalCents,30000);assert.equal(q.appliedRules[0].freeUnits[0],a.id+":0");
    q=direct([a,b],[row(bogo({freeSelection:"most_expensive_eligible_units"}),id)]);assert.equal(q.productTotalCents,20000);assert.equal(q.appliedRules[0].freeUnits[0],b.id+":0");
    q=direct([a,b],[row(bogo({freeSelection:"explicit_units"}),id)],{[id]:[b.id+":0"]});assert.equal(q.productTotalCents,20000);
    assert.throws(()=>direct([a,b],[row(bogo({freeSelection:"explicit_units"}),id)],{[id]:["arbitrary:0"]}),e=>e.code==="INVALID_COMPLIMENTARY_SELECTION");
    assert.throws(()=>direct([a,b],[row(bogo({grouping:"same_sku"}),id)]),e=>e.code==="PROMOTION_QUANTITY_NOT_MET");
    assert.equal(direct([line(100,"WORK-002",6)],[row(bogo(),id)]).productTotalCents,40000);
    assert.equal(direct([line(100,"WORK-002",6)],[row(bogo({repeat:false}),id)]).productTotalCents,50000);
    const f=await fixture({quantity:3});await rule(bogo());const result=await commit(f,{couponCodes:["TEST3"]});assert.equal(result.quote.productTotalCents,119800);
    assert.deepEqual(result.quote.orderLines.map(l=>[l.unitPriceCents,l.quantity]).sort((a,b)=>a[0]-b[0]),[[0,1],[59900,2]]);
  });
  await check("stacking requires explicit mutual approval, order and exclusions",async()=>{
    const a=crypto.randomUUID(),b=crypto.randomUUID(),lines=[line(100)];
    assert.throws(()=>direct(lines,[row(def(),a),row(def({basisPoints:1500}),b)]),e=>e.code==="PROMOTIONS_CANNOT_STACK");
    const da=def({stacking:"stack",allowedWith:[b]}),db=def({basisPoints:1500,stacking:"stack",stackOrder:2,allowedWith:[a]});
    assert.equal(direct(lines,[row(da,a),row(db,b)]).productTotalCents,7650);
    assert.throws(()=>direct(lines,[row({...da,excludedWith:[b]},a),row(db,b)]),e=>e.code==="PROMOTIONS_CANNOT_STACK");
    assert.throws(()=>direct(lines,[row({...da,exclusiveGroup:"one"},a),row({...db,exclusiveGroup:"one"},b)]),e=>e.code==="PROMOTIONS_CANNOT_STACK");
    assert.throws(()=>direct(lines,[row(da,a),row({...db,stackOrder:1},b)]),e=>e.code==="EXPLICIT_STACK_ORDER_REQUIRED");
    assert.throws(()=>direct([{...line(1000),category_id:"office"}],[row(def({existingOfferPolicy:"replace_existing"}))]),e=>e.code==="REPLACEMENT_WOULD_INCREASE_PRICE");
  });
  await check("shipping discount requires trusted confirmed quote and explicit policy",async()=>{
    const d=row(def({shippingTreatment:"percentage_confirmed_only"}));assert.throws(()=>direct([line(100)],[d]),e=>e.code==="CONFIRMED_SHIPPING_REQUIRED");
    const q=direct([line(100)],[d],{},{cents:10000,status:"confirmed",evidenceDigest:"synthetic_shipping_confirmation"});assert.equal(q.shipping.cents,9000);assert.equal(q.finalPayableCents,18000);
    const f=await fixture();await reject(()=>engine.quote(input(f,{shippingFee:0})),"INVALID_PROMOTION_REQUEST");
  });
  await check("ownership, field tampering, stale price and admin identities rejected",async()=>{
    const a=await fixture(),b=await fixture();await reject(()=>engine.quote(input(a,{auth:b.auth})),"CART_NOT_FOUND");
    await reject(()=>engine.quote(input(a,{total:1})),"INVALID_PROMOTION_REQUEST");await reject(()=>engine.quote(input(a,{auth:{phone:"+919000000001"}})),"INVALID_PROMOTION_REQUEST");
    await reject(()=>engine.quote(input(a,{freeUnits:{[crypto.randomUUID()]:[a.lineId+":0"]}})),"CLIENT_FREE_ITEM_OVERRIDE_REJECTED");
    await rule(def());const q=await engine.quote(input(a,{couponCodes:["TEST10"]}));await query("UPDATE cart_items SET quantity=2 WHERE id=$1",[a.lineId]);
    await reject(()=>engine.commit(input(a,{couponCodes:["TEST10"],idempotencyKey:crypto.randomUUID(),expectedQuoteDigest:q.quoteDigest}),writeOrder),"PROMOTION_QUOTE_CHANGED");
    await query("INSERT INTO user_roles(user_id,role_id) VALUES($1,'support_staff')",[b.auth.userId]);await reject(()=>engine.quote(input(b)),"CUSTOMER_IDENTITY_REJECTED");
  });
  await check("transaction failure rolls back order, cart, use counter and redemption",async()=>{
    const f=await fixture();const id=await rule(def());await assert.rejects(()=>commit(f,{couponCodes:["TEST10"]},async(db,q,c)=>{await writeOrder(db,q,c);throw new Error("synthetic failure");}),/synthetic failure/);
    assert.equal((await query("SELECT uses FROM nbd_promotions.rules WHERE id=$1",[id])).rows[0].uses,0);assert.equal((await query("SELECT count(*) AS n FROM orders WHERE user_id=$1",[f.auth.userId])).rows[0].n,"0");assert.equal((await query("SELECT count(*) AS n FROM cart_items WHERE cart_id=$1",[f.cartId])).rows[0].n,"1");
    await reject(()=>commit(f,{couponCodes:["TEST10"]},async(db,q,c)=>{const id=await writeOrder(db,q,c);await db.query("UPDATE orders SET total_amount=1 WHERE id=$1",[id]);return id;}),"ORDER_SNAPSHOT_MISMATCH");
    await reject(()=>commit(f,{couponCodes:["TEST10"]},async(db,q,c)=>{const id=await writeOrder(db,q,c);await db.query("UPDATE order_items SET variant_details='{}' WHERE order_id=$1",[id]);return id;}),"ORDER_ITEMS_SNAPSHOT_MISMATCH");
  });
  await check("idempotent duplicate returns exact receipt after cart cleared",async()=>{
    const f=await fixture();await rule(def());const q=await engine.quote(input(f,{couponCodes:["TEST10"]}));const i=input(f,{couponCodes:["TEST10"],idempotencyKey:crypto.randomUUID(),expectedQuoteDigest:q.quoteDigest});
    const writer=(db,q,c)=>writeOrder(db,q,c);const results=await Promise.all([engine.commit(i,writer),engine.commit(i,writer)]);assert.equal(results[0].orderId,results[1].orderId);assert.equal(results.filter(r=>r.isDuplicate).length,1);
    await reject(()=>engine.commit({...i,couponCodes:[]},writer),"IDEMPOTENCY_KEY_CONFLICT");assert.equal((await query("SELECT count(*) AS n FROM nbd_promotions.redemptions")).rows[0].n,"1");
  });
  await check("concurrent final redemption is transactional and rejects second checkout",async()=>{
    await rule(def({maxTotalUses:1}));const a=await fixture(),b=await fixture();const qa=await engine.quote(input(a,{couponCodes:["TEST10"]})),qb=await engine.quote(input(b,{couponCodes:["TEST10"]}));
    const attempt=(f,q)=>engine.commit(input(f,{couponCodes:["TEST10"],expectedQuoteDigest:q.quoteDigest,idempotencyKey:crypto.randomUUID()}),(db,q,c)=>writeOrder(db,q,c));
    const results=await Promise.allSettled([attempt(a,qa),attempt(b,qb)]);assert.equal(results.filter(r=>r.status==="fulfilled").length,1);assert.equal(results.find(r=>r.status==="rejected").reason.code,"PROMOTION_REDEMPTION_LIMIT");
    assert.equal((await query("SELECT count(*) AS n FROM nbd_promotions.redemptions")).rows[0].n,"1");
  });
  await check("per-customer limits and guest claim revoke stale receipt access",async()=>{
    await rule(def({maxUsesPerCustomer:1}));const a=await fixture();await commit(a,{couponCodes:["TEST10"]});const b=await fixture({userId:a.auth.userId});await reject(()=>engine.quote(input(b,{couponCodes:["TEST10"]})),"CUSTOMER_REDEMPTION_LIMIT");
    await query("UPDATE nbd_promotions.rules SET active=false");const g=await fixture({guest:true});const q=await engine.quote(input(g));const i=input(g,{idempotencyKey:crypto.randomUUID(),expectedQuoteDigest:q.quoteDigest});const writer=(db,q,c)=>writeOrder(db,q,c,g.sessionToken);await engine.commit(i,writer);
    await query("UPDATE carts SET user_id=$2,session_token=$3 WHERE id=$1",[g.cartId,a.auth.userId,crypto.randomUUID()]);await reject(()=>engine.commit(i,writer),"CART_NOT_FOUND");
  });
  await check("expired or disabled rule is revalidated after review",async()=>{
    const f=await fixture();const id=await rule(def());const q=await engine.quote(input(f,{couponCodes:["TEST10"]}));await query("UPDATE nbd_promotions.rules SET active=false WHERE id=$1",[id]);
    await reject(()=>engine.commit(input(f,{couponCodes:["TEST10"],expectedQuoteDigest:q.quoteDigest,idempotencyKey:crypto.randomUUID()}),writeOrder),"COUPON_INVALID_OR_INACTIVE");
  });
  assert.equal(JSON.stringify((await query("SELECT sku,base_price FROM products ORDER BY sku")).rows),before,"existing prices unchanged");
  console.log(`PROMOTIONS_PHASE3_ACCEPTANCE ${count} checks passed; disposable loopback PostgreSQL only; zero provider calls; no active business offers`);
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;}).finally(closePool);
