"use strict";
const crypto=require("node:crypto");
const {getPool}=require("../../../../src/db/pool");
const carts=require("../../../../src/services/cartService");
const orders=require("../../../../src/services/orderService");
const {PromotionEngine}=require("../../promotions/engine.cjs");
const {cents}=require("../../promotions/calculator.cjs");
const {UUID,fail}=require("../../promotions/rules.cjs");
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const sha=v=>crypto.createHash("sha256").update(JSON.stringify(stable(v))).digest("hex");
function assertFixture(pool){require("../../../../scripts/withDisposableCheckoutDb").verifyFixture();if(pool!==getPool())throw fail("EXISTING_BACKEND_POOL_REQUIRED",403);}
function sizing(item){const raw={shape:item.shape,length:item.length,sizing_preset:item.sizingPreset??item.sizing_preset,custom_measurements:item.customMeasurements??item.custom_measurements??null};const normalized=carts.validateSizing(raw);if(sha(raw)!==sha(normalized))throw fail("SIZING_REVIEW_REQUIRED");return normalized;}
class CommerceAdapter {
 #proofs=new WeakMap();
 constructor({pool,identityKey}){assertFixture(pool);this.pool=pool;this.key=identityKey;this.engine=new PromotionEngine(pool,{identityKey,allowIsolatedCheckout:true});}
 issueOwnerProof({userId,sessionToken}){const auth=userId?{userId}:{sessionToken};this.engine.validateInput({cartId:"00000000-0000-0000-0000-000000000000",auth});const proof=Object.freeze({kind:"commerce4_verified_owner"});this.#proofs.set(proof,{auth,expiresAt:Date.now()+300000});return proof;}
 async owner(proof){const p=proof&&typeof proof==="object"?this.#proofs.get(proof):null;if(!p||p.expiresAt<=Date.now())throw fail("VERIFIED_CART_OWNER_REQUIRED",401);
  if(p.auth.userId){const u=(await this.pool.query("SELECT id FROM users WHERE id=$1 AND is_active=true AND NOT EXISTS(SELECT 1 FROM user_roles WHERE user_id=$1)",[p.auth.userId])).rows[0];if(!u)throw fail("CUSTOMER_IDENTITY_REJECTED",403);}return p.auth;}
 digest(...parts){return crypto.createHmac("sha256",this.key).update(JSON.stringify(stable(parts))).digest("hex");}
 checked(input,checkout=false){const keys=["cartId","couponCodes","selectedRuleIds","freeUnits",...(checkout?["customer","shippingAddress","customerNotes","idempotencyKey","expectedQuoteDigest"]:[])];
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k))||!UUID.test(input.cartId||""))throw fail("INVALID_COMMERCE_REQUEST");
  if(checkout&&(typeof input.idempotencyKey!=="string"||!/^[A-Za-z0-9_-]{8,128}$/.test(input.idempotencyKey)||(input.expectedQuoteDigest!==undefined&&!/^[a-f0-9]{64}$/.test(input.expectedQuoteDigest))))throw fail("INVALID_CHECKOUT_RETRY_KEY");
  if(input.customerNotes!==undefined&&(typeof input.customerNotes!=="string"||input.customerNotes.length>500))throw fail("INVALID_CUSTOMER_NOTES");
  if(input.freeUnits!==undefined&&(!input.freeUnits||typeof input.freeUnits!=="object"||Array.isArray(input.freeUnits)))throw fail("INVALID_COMMERCE_REQUEST");
 }
 promoInput(input,auth){return {cartId:input.cartId,auth,...Object.fromEntries(["couponCodes","selectedRuleIds","freeUnits"].filter(k=>input[k]!==undefined).map(k=>[k,input[k]]))};}
 async mode(input,auth){const p=this.promoInput(input,auth);this.engine.validateInput(p);
  if((p.couponCodes||[]).length||(p.selectedRuleIds||[]).length||Object.keys(p.freeUnits||{}).length)return "isolated_promotions";
  return (await this.pool.query("SELECT 1 FROM nbd_promotions.rules WHERE active=true AND coupon IS NULL LIMIT 1")).rowCount?"isolated_promotions":"existing_backend";
 }
 async quote(proof,input){this.checked(input);const auth=await this.owner(proof),mode=await this.mode(input,auth);
  if(mode==="isolated_promotions"){const quote=await this.engine.quote(this.promoInput(input,auth));return {...quote,mode,isolated:true,checkoutConnected:"disposable_fixture",sendAllowed:false};}
  const data=await carts.getCartDetails({cartId:input.cartId,userId:auth.userId||null,sessionToken:auth.sessionToken||null});if(!data.items.length)throw fail("EMPTY_CART");
  for(const item of data.items){if(!item.isAvailable)throw fail("PRODUCT_UNAVAILABLE");carts.validateQuantity(item.quantity);sizing(item);}
  const facts={schemaVersion:1,currency:"INR",mode,items:data.items.map(i=>({lineId:i.id,productId:i.productId,sku:i.sku,name:i.productName,quantity:i.quantity,variantDetails:sizing(i),regularUnitCents:cents(i.basePrice),baselineUnitCents:cents(i.unitPrice),totalCents:cents(i.itemTotal)})),
   subtotalCents:cents(data.totals.subtotal),productTotalCents:cents(data.totals.totalAmount),recordedTotalCents:cents(data.totals.totalAmount),appliedRules:[],shipping:{cents:0,status:"confirmation_required"},finalPayableCents:null,isolated:true,sendAllowed:false};
  return {...facts,factsDigest:sha(facts),quoteDigest:this.digest("baseline_quote",auth,input.cartId,facts)};
 }
 async bindAttempt(auth,input,details){return this.engine.tx(async db=>{
  const actor=this.digest("owner",auth.userId||null,auth.sessionToken||null),key=this.digest("key",input.idempotencyKey),request=sha({cartId:input.cartId,details,couponCodes:input.couponCodes||[],selectedRuleIds:input.selectedRuleIds||null,freeUnits:input.freeUnits||{}});
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[actor+key]);
  let row=(await db.query("SELECT * FROM nbd_commerce4.attempts WHERE actor_digest=$1 AND key_digest=$2",[actor,key])).rows[0];
  if(row&&row.request_digest!==request)throw fail("IDEMPOTENCY_KEY_CONFLICT",409);
  if(!row){const mode=await this.mode(input,auth);row=(await db.query("INSERT INTO nbd_commerce4.attempts(actor_digest,key_digest,request_digest,mode)VALUES($1,$2,$3,$4)RETURNING *",[actor,key,request,mode])).rows[0];}
  return row;
 });}
 async hasReceipt(auth,input,attempt){if(attempt.order_id)return true;
  if(attempt.mode==="existing_backend"){const h=crypto.createHash("sha256").update(JSON.stringify([auth.userId?"account":"guest",auth.userId||auth.sessionToken,input.idempotencyKey.trim()])).digest("hex");return Boolean((await this.pool.query("SELECT 1 FROM checkout_attempts WHERE attempt_hash=$1",[h])).rowCount);}
  const actor=this.engine.digest(auth.userId?"account":"guest",auth.userId||auth.sessionToken),key=this.engine.digest("checkout_key",input.idempotencyKey);
  return Boolean((await this.pool.query("SELECT 1 FROM nbd_promotions.checkout_receipts WHERE actor_digest=$1 AND key_digest=$2",[actor,key])).rowCount);
 }
 async checkout(proof,input){assertFixture(this.pool);if(input?.retryOnly===true)return this.retry(proof,input);this.checked(input,true);const auth=await this.owner(proof);
  const details={customer:orders.validateCustomerDetails(input.customer),shippingAddress:orders.validateShippingAddress(input.shippingAddress),customerNotes:input.customerNotes||null};
  const attempt=await this.bindAttempt(auth,input,details),prior=await this.hasReceipt(auth,input,attempt);let result;
  if(attempt.mode==="existing_backend"){
   if(!prior&&input.expectedQuoteDigest){try{const quote=await this.quote(proof,{cartId:input.cartId});if(quote.mode!==attempt.mode||quote.quoteDigest!==input.expectedQuoteDigest)throw fail("PROMOTION_QUOTE_CHANGED",409);}
    catch(e){if(!await this.hasReceipt(auth,input,attempt))throw e;/* A concurrent owning core checkout committed and emptied the cart. Its receipt is re-authorized below. */}}
   result=await orders.createOrderFromCart({cartId:input.cartId,userId:auth.userId||null,sessionToken:auth.sessionToken||null,...details,idempotencyKey:input.idempotencyKey});
  }else{
   let claimSecret;const committed=await this.engine.commit({...this.promoInput(input,auth),idempotencyKey:input.idempotencyKey,expectedQuoteDigest:input.expectedQuoteDigest},(db,quote,context)=>this.writePromotedOrder(db,quote,context,auth,details,s=>{claimSecret=s;}));
   result={...await orders.getOrderById(committed.orderId,{userId:auth.userId||null,sessionToken:auth.sessionToken||null}),isDuplicate:committed.isDuplicate,promotionReceiptId:committed.receiptId,...(claimSecret?{claimSecret}:{})};
  }
  await this.pool.query("UPDATE nbd_commerce4.attempts SET order_id=$3 WHERE actor_digest=$1 AND key_digest=$2",[attempt.actor_digest,attempt.key_digest,result.order.id]);
  return {...result,mode:attempt.mode,isolated:true,paymentTaken:false,shippingStatus:"confirmation_required",finalPayableCents:null,sendAllowed:false};
 }
 async retry(proof,input){
  if(!input||Object.keys(input).some(k=>!["cartId","idempotencyKey","retryOnly"].includes(k)))throw fail("INVALID_COMMERCE_REQUEST");this.checked({cartId:input.cartId,idempotencyKey:input.idempotencyKey},true);
  const auth=await this.owner(proof),actor=this.digest("owner",auth.userId||null,auth.sessionToken||null),key=this.digest("key",input.idempotencyKey),attempt=(await this.pool.query("SELECT * FROM nbd_commerce4.attempts WHERE actor_digest=$1 AND key_digest=$2",[actor,key])).rows[0];
  if(!attempt)throw fail("CHECKOUT_ATTEMPT_NOT_FOUND",404);let result;
  if(attempt.mode==="existing_backend")result=await orders.createOrderFromCart({cartId:input.cartId,userId:auth.userId||null,sessionToken:auth.sessionToken||null,retryOnly:true,idempotencyKey:input.idempotencyKey});
  else {const pactor=this.engine.digest(auth.userId?"account":"guest",auth.userId||auth.sessionToken),pkey=this.engine.digest("checkout_key",input.idempotencyKey),r=(await this.pool.query("SELECT * FROM nbd_promotions.checkout_receipts WHERE actor_digest=$1 AND key_digest=$2",[pactor,pkey])).rows[0];if(!r||r.cart_id!==input.cartId)throw fail("CHECKOUT_ATTEMPT_NOT_FOUND",404);await this.engine.tx(db=>carts.resolveCart(db,{cartId:input.cartId,userId:auth.userId||null,sessionToken:auth.sessionToken||null}));result={...await orders.getOrderById(r.order_id,{userId:auth.userId||null,sessionToken:auth.sessionToken||null}),isDuplicate:true,promotionReceiptId:r.id};}
  return {...result,mode:attempt.mode,isolated:true,paymentTaken:false,shippingStatus:"confirmation_required",finalPayableCents:null,sendAllowed:false};
 }
 async writePromotedOrder(db,quote,context,auth,details,onClaim){
  await carts.resolveCart(db,{cartId:context.cartId,userId:auth.userId||null,sessionToken:auth.sessionToken||null});
  for(const item of quote.items){carts.validateQuantity(item.quantity);sizing(item.variantDetails);}
  const seq=(await db.query("SELECT nextval('order_number_seq') AS n")).rows[0].n;
  const claimSecret=auth.userId?null:crypto.randomBytes(16).toString("hex"),claimHash=claimSecret?crypto.createHash("sha256").update(claimSecret).digest("hex"):null;if(claimSecret&&onClaim)onClaim(claimSecret);
  const order=(await db.query(`INSERT INTO orders(order_number,user_id,guest_session_token,customer_name,customer_phone,customer_email,shipping_address,subtotal,discount_amount,shipping_fee,total_amount,guest_claim_hash,customer_notes)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,["NBD-ORD-"+seq,auth.userId||null,auth.userId?null:auth.sessionToken,details.customer.name,details.customer.phone,details.customer.email,JSON.stringify(details.shippingAddress),quote.subtotalCents/100,(quote.subtotalCents-quote.productTotalCents)/100,quote.shipping.cents/100,quote.recordedTotalCents/100,claimHash,details.customerNotes])).rows[0];
  for(const l of quote.orderLines)await db.query("INSERT INTO order_items(order_id,product_id,product_name,sku,unit_price,quantity,total_price,variant_details)VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[order.id,l.productId,l.name,l.sku,l.unitPriceCents/100,l.quantity,l.totalCents/100,JSON.stringify({...l.variantDetails,source:"isolated_promotions",promotionFactsDigest:quote.factsDigest})]);
  await db.query("INSERT INTO order_status_history(order_id,status_type,to_status,actor_type,actor_id,notes)VALUES($1,'order','PENDING','customer',$2,'Isolated Phase 4 promotion checkout; no payment or message sent')",[order.id,auth.userId||null]);
  await db.query("INSERT INTO audit_logs(actor_id,actor_role,action,target_entity,target_id,diff)VALUES($1,$2,'ISOLATED_ORDER_CREATED','orders',$3,$4)",[auth.userId||null,auth.userId?"customer":"guest",order.id,JSON.stringify({factsDigest:quote.factsDigest,productTotalCents:quote.productTotalCents})]);
  return order.id;
 }
}
module.exports={CommerceAdapter,assertFixture};
