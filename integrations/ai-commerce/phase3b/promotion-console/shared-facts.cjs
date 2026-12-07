"use strict";
const crypto=require("node:crypto");
const { validateRule,fail }=require("../../promotions/rules.cjs");
const surfaces=["catalogue","checkout","divv","marketing"];
function freeze(v){if(v&&typeof v==="object"&&!Object.isFrozen(v)){Object.values(v).forEach(freeze);Object.freeze(v);}return v;}
const digest=v=>crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex");
// All four consumers receive the same common facts object. These adapters do not
// send marketing, render unconstrained copy, activate proposals or commit orders.
function createCommercialAdapters(engine,{resolveCustomer,authorizeMarketing}={}) {
  if(!engine||typeof engine.catalogueFacts!=="function"||typeof engine.quote!=="function")throw fail("COMMERCIAL_ENGINE_REQUIRED");
  async function catalogue(){
    const snapshot=await engine.catalogueFacts();
    if(snapshot.currency!=="INR"||!Array.isArray(snapshot.products)||!Array.isArray(snapshot.conditionalRules))throw fail("INVALID_COMMERCIAL_SNAPSHOT",503);
    for(const p of snapshot.products)if(!p.sku||![p.regularUnitCents,p.currentUnitCents].every(n=>Number.isSafeInteger(n)&&n>=0)||p.currentUnitCents>p.regularUnitCents)throw fail("INVALID_COMMERCIAL_SNAPSHOT",503);
    const conditional=snapshot.conditionalRules.map(r=>({id:r.id,version:r.version,terms:validateRule(r.terms),eligibilityGuaranteed:false,requiresAuthoritativeCartQuote:true}));
    const facts={schemaVersion:1,currency:"INR",kind:"catalogue_conditional",products:snapshot.products,conditionalRules:conditional,
      sourceRevision:snapshot.revision,shipping:{status:"confirmation_required",finalPayableCents:null},canPromiseCustomerDiscount:false,canSend:false};
    return freeze({...facts,factsDigest:digest(facts)});
  }
  async function quote(request,surface){
    if(typeof resolveCustomer!=="function")throw fail("AUTHENTICATED_CUSTOMER_RESOLVER_REQUIRED",403);
    if(!request||typeof request!=="object"||Array.isArray(request)||Object.keys(request).some(k=>!["cartId","couponCodes","selectedRuleIds","freeUnits","customerContext"].includes(k)))throw fail("INVALID_SHARED_FACTS_REQUEST");
    // customerContext is an opaque server-side capability; a resolver must reject
    // raw body identity data. No auth/userId/sessionToken comes from the request.
    const auth=await resolveCustomer(request.customerContext);
    if(!auth||typeof auth!=="object")throw fail("AUTHENTICATED_CUSTOMER_REQUIRED",401);
    if(surface==="marketing" && (typeof authorizeMarketing!=="function" || await authorizeMarketing(request.customerContext,{auth,cartId:request.cartId})!==true))throw fail("MARKETING_CONSENT_REQUIRED",403);
    const {customerContext,...safe}=request,raw=await engine.quote({...safe,auth}),common=engine.facts(raw);
    return freeze({...common,kind:"owned_cart_quote",sourceRevision:raw.sourceRevision,quoteDigest:raw.quoteDigest,canPromiseCustomerDiscount:common.appliedRules.length>0,
      canPromiseFinalTotal:common.finalPayableCents!==null,requiresFreshCheckoutValidation:true,canSend:false});
  }
  const read=async(surface,request)=>{if(!surfaces.includes(surface))throw fail("UNKNOWN_COMMERCIAL_SURFACE");return request===undefined?catalogue():quote(request,surface);};
  return freeze({read,catalogue:request=>read("catalogue",request),checkout:request=>read("checkout",request),divv:request=>read("divv",request),marketing:request=>read("marketing",request)});
}
module.exports={createCommercialAdapters};
