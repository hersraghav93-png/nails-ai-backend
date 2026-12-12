'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const context=new AsyncLocalStorage();
const now=()=>performance.now();
async function measure(name,fn){const s=context.getStore(),t=now();try{return await fn();}finally{if(s){s[name]=(s[name]||0)+now()-t;if(name==='db')s.queries++;}}}
function poolTiming(pool){
 const client=c=>new Proxy(c,{get(t,k){if(k==='query')return (...a)=>measure('db',()=>t.query(...a));const v=Reflect.get(t,k);return typeof v==='function'?v.bind(t):v;}});
 return new Proxy(pool,{get(t,k){if(k==='connect')return async()=>client(await measure('acquire',()=>t.connect()));if(k==='query')return (...a)=>measure('db',()=>t.query(...a));const v=Reflect.get(t,k);return typeof v==='function'?v.bind(t):v;}});
}
function requestTiming(req,res,next){const s={queries:0},t=now(),json=res.json;res.json=function(...args){res.set('Server-Timing',['app;dur='+(now()-t).toFixed(2),'db;dur='+(s.db||0).toFixed(2),'acquire;dur='+(s.acquire||0).toFixed(2),'queries;desc="'+s.queries+'"'].join(', '));return json.apply(this,args);};context.run(s,next);}
module.exports={measure,poolTiming,requestTiming};
