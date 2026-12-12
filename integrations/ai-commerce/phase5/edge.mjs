// Same-origin Pages gateway. No database, model, customer identity or billing here.
export async function commerceGateway(request,env){
 const u=new URL(request.url),api=u.pathname.startsWith('/commerce/')||u.pathname.startsWith('/operator/api/')||u.pathname.startsWith('/api/');
 if(!api)return null;
 const headers={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
 const deny=(code,status)=>Response.json({error:code},{status,headers});
 const businessApi=/^\/api\/(products|services|cart|orders|bookings|auth|customer|admin|portfolio|reviews|analytics)(?:\/|$)/.test(u.pathname);
 if(!businessApi&&env.NBD5_ENABLED!=='true')return deny('DIVV_DISABLED',404);
 if(!['GET','POST','PUT','PATCH','DELETE','HEAD'].includes(request.method))return deny('METHOD_NOT_ALLOWED',405);
 if(u.origin!==env.NBD5_STOREFRONT_ORIGIN)return deny('SITE_HOST_REJECTED',403);
 if(request.headers.get('origin')&&request.headers.get('origin')!==u.origin)return deny('SITE_ORIGIN_REJECTED',403);
 if(!['GET','HEAD'].includes(request.method)&&request.headers.get('origin')!==u.origin)return deny('SITE_ORIGIN_REQUIRED',403);
 const allowed=/^\/commerce\/(ready|session|message|history|handover|logout|consent)$/.test(u.pathname)||/^\/operator\/api\/(session|dashboard|inbox|deliveries|automations|audit|kill|review\/[a-f0-9]{64}|draft\/[a-f0-9]{64}|approve\/[a-f0-9]{64}|control\/[a-f0-9]{64}|offers(?:\/(?:audit|[a-f0-9-]{36}))?)$/.test(u.pathname);

 if((!allowed&&!businessApi)||!businessApi&&u.search||/%(?:2e|2f|5c)|\.\./i.test(u.pathname))return deny('ROUTE_NOT_ALLOWED',404);
 if(!['https://nails-ai-backend.onrender.com','https://nailsbydivya-staging-api.onrender.com'].includes(env.NBD5_BACKEND_ORIGIN)||!env.NBD5_PROXY_KEY||env.NBD5_PROXY_KEY.length<32)return deny('DIVV_UNAVAILABLE',503);
 let body;
 if(!['GET','HEAD'].includes(request.method)){
  if(!request.headers.get('content-type')?.startsWith('application/json'))return deny('JSON_REQUIRED',415);
  const reader=request.body?.getReader(),chunks=[];let size=0;
  if(reader)try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>32768){await reader.cancel();return deny('PAYLOAD_LIMIT',413);}chunks.push(value);}}finally{reader.releaseLock();}
  body=new Uint8Array(size);let offset=0;for(const c of chunks){body.set(c,offset);offset+=c.length;}
 }
 const h=new Headers();for(const name of ['origin','content-type','authorization','x-csrf-token','cookie','x-cart-session','x-claim-secret','idempotency-key','x-checkout-key'])if(request.headers.has(name))h.set(name,request.headers.get(name));
 h.set('x-nbd-edge-key',env.NBD5_PROXY_KEY);h.set('x-nbd-site-origin',u.origin);
 try{
  const r=await fetch(env.NBD5_BACKEND_ORIGIN+u.pathname+(businessApi?u.search:''),{method:request.method,headers:h,body,redirect:'error',signal:AbortSignal.timeout(12000)});
  const out=new Headers(headers);out.set('Content-Type','application/json');
  for(const name of ['x-cart-session','x-claim-secret'])if(r.headers.has(name))out.set(name,r.headers.get(name));
  // Customer cookies are host-only and Secure. Never relay a Domain cookie.
  for(const c of r.headers.getSetCookie())if(!/;\s*domain=/i.test(c)&&/^nbd_customer_session=/.test(c)&&/;\s*Secure(?:;|$)/i.test(c))out.append('Set-Cookie',c);
  return new Response(r.body,{status:r.status,headers:out});
 }catch{return deny('DIVV_TEMPORARILY_UNAVAILABLE',503);}
}
