"use strict";
(()=>{
 if(!["localhost","127.0.0.1"].includes(location.hostname)||location.port!=="8870"||!window.NailsApi||window.NBDCommerce4)return;
 const api=window.NailsApi,scoped=Object.create(api);scoped.getBaseUrl=()=>location.origin;
 let approvedCode="",checkedBuyer=null,currentQuote=null,checking=false;
 const message=(text,error=false)=>{const e=document.getElementById("nbd-commerce-code-status");if(e){e.textContent=text;e.style.color=error?"#8f3443":"#51424e";}};
 function identity(){const buyer=api.getBuyerId?.()||null;if(checkedBuyer!==buyer){checkedBuyer=buyer;approvedCode="";currentQuote=null;}return buyer;}
 async function quote({checkout,cartId,code=approvedCode}={}){
  const buyer=identity(),cart=cartId?null:await api.getCart(),id=cartId||cart?.cart?.id;
  if(!id)throw new Error("Open your bag again to verify its current contents.");
  const context=checkout||{buyer,sessionToken:buyer?null:cart.cart.sessionToken};
  const q=await scoped.request("/commerce/quote",{method:"POST",checkout:context,body:{cartId:id,...(code?{couponCodes:[code]}:{})}});
  currentQuote=q;return q;
 }
 const friendly=e=>/COUPON_INVALID_OR_INACTIVE/.test(e.message||e.code||"")?"This code is not active. No discount has been applied. Remove it to continue with the existing price.":e.message||"The backend could not verify this code. No discount was applied.";
 async function checkCode(){if(checking)return;checking=true;const button=document.getElementById("nbd-commerce-code-check");if(button)button.disabled=true;try{
  const code=document.getElementById("nbd-commerce-code")?.value.trim()||"";message("Checking your code…");const q=await quote({code});approvedCode=code;
  message("Verified items total: "+new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(q.productTotalCents/100)+". Delivery charge and timing are confirmed separately before payment.");
 }catch(e){approvedCode="";currentQuote=null;message(friendly(e),true);}finally{checking=false;if(button)button.disabled=false;}}
 function mount(){const footer=document.getElementById("cart-drawer-footer"),cta=document.getElementById("cart-checkout-cta");if(!footer||!cta||document.getElementById("nbd-commerce-code-panel"))return;
  const panel=document.createElement("div");panel.id="nbd-commerce-code-panel";panel.style.cssText="border-top:1px solid #e8e2e6;padding:14px 0;margin-top:8px";
  const label=document.createElement("label");label.htmlFor="nbd-commerce-code";label.textContent="Have a coupon code?";label.style.cssText="display:block;font-size:13px;margin-bottom:8px";
  const row=document.createElement("div");row.style.cssText="display:flex;gap:8px;flex-wrap:wrap";const input=document.createElement("input");input.id="nbd-commerce-code";input.type="text";input.maxLength=32;input.autocomplete="off";input.placeholder="Enter a code to verify";input.style.cssText="flex:1;min-width:130px;border:1px solid #d8cbd4;border-radius:6px;padding:10px;font:inherit";
  input.addEventListener("input",()=>{approvedCode="";currentQuote=null;message(input.value.trim()?"Check this code before continuing.":"Your current item prices apply.");});
  const check=document.createElement("button");check.id="nbd-commerce-code-check";check.type="button";check.textContent="Check code";check.style.cssText="padding:10px;border:1px solid #d8cbd4;border-radius:6px;background:#f5eef3;color:#4d3346;cursor:pointer";check.onclick=()=>void checkCode();
  const remove=document.createElement("button");remove.type="button";remove.textContent="Remove";remove.style.cssText=check.style.cssText;remove.onclick=()=>{input.value="";approvedCode="";currentQuote=null;message("Code removed. Your current item prices apply.");};
  const status=document.createElement("p");status.id="nbd-commerce-code-status";status.setAttribute("role","status");status.setAttribute("aria-live","polite");status.style.cssText="font-size:12px;line-height:1.5;margin:10px 0 0";status.textContent="Have a code? We’ll check whether it applies to your bag.";row.append(input,check,remove);panel.append(label,row,status);cta.before(panel);
 }
 api.createOrder=async function(orderData,checkout){identity();const key=orderData.idempotency_key||checkout?.key,cartId=orderData.cart_id||checkout?.cartId;
  if(orderData.retry_only===true){const result=await scoped.request("/commerce/checkout",{method:"POST",checkout,body:{cartId,idempotencyKey:key,retryOnly:true}});window.dispatchEvent(new CustomEvent("nbd_cart_updated",{detail:null}));return {status:"success",...result};}
  const entered=document.getElementById("nbd-commerce-code")?.value.trim()||"";if(entered&&entered!==approvedCode)throw Object.assign(new Error("Verify or remove the coupon code before continuing. No discount has been applied."),{code:"COUPON_REVIEW_REQUIRED"});
  const fresh=await quote({checkout,cartId,code:approvedCode}),body={cartId,idempotencyKey:key,customer:orderData.customer,shippingAddress:orderData.shipping_address||orderData.shippingAddress,...(orderData.customer_notes?{customerNotes:orderData.customer_notes}:{}),expectedQuoteDigest:fresh.quoteDigest,...(approvedCode?{couponCodes:[approvedCode]}:{})};
  const result=await scoped.request("/commerce/checkout",{method:"POST",checkout,body});approvedCode="";currentQuote=null;window.dispatchEvent(new CustomEvent("nbd_cart_updated",{detail:null}));return {status:"success",message:"Order request recorded in the isolated fixture. No payment taken.",...result};
 };
 window.NBDCommerce4=Object.freeze({quote,checkCode,mount});mount();window.addEventListener("nbd_cart_updated",mount);
})();
