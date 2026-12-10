'use strict';
// Transport adapter for local acceptance only. Preserves real Host headers when
// modelling the HTTPS Pages/Render origins over loopback. Never imported by RC.
exports.fetch=async(url,options={})=>new Promise((resolve,reject)=>{
 const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname))return reject(Error('LOOPBACK_ONLY'));
 const req=require('node:http').request(u,{method:options.method||'GET',headers:Object.fromEntries(new Headers(options.headers||{})),signal:options.signal},res=>{const parts=[];res.on('data',p=>parts.push(p));res.on('end',()=>{const h=new Headers();for(let i=0;i<res.rawHeaders.length;i+=2)h.append(res.rawHeaders[i],res.rawHeaders[i+1]);resolve(new Response(['HEAD'].includes(options.method)||[204,304].includes(res.statusCode)?null:Buffer.concat(parts),{status:res.statusCode,headers:h}));});});req.on('error',reject);if(options.body)req.write(options.body);req.end();
});
