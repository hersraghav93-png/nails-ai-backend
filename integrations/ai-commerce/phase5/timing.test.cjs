'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {requestTiming,poolTiming}=require('./timing.cjs');
test('concurrent request timing is isolated and omits query text and identifiers',async()=>{
 const pool=poolTiming({async query(sql){await new Promise(r=>setTimeout(r,2));if(sql==='fail')throw Error('private');return {rows:[]};},async connect(){return {async query(){return {rows:[]};},release(){}};}});
 const run=n=>new Promise((resolve,reject)=>{const res={set(k,v){this.value=v;},json(){resolve(this.value);}};requestTiming({},res,()=>{(async()=>{for(let i=0;i<n;i++)await pool.query('customer-secret');const c=await pool.connect();try{await c.query('private')}finally{c.release()}try{await pool.query('fail')}catch{}res.json({})})().catch(reject)});});
 const [a,b]=await Promise.all([run(1),run(3)]);assert.match(a,/queries;desc="3"/);assert.match(b,/queries;desc="5"/);for(const h of [a,b])assert.doesNotMatch(h,/customer-secret|private|fail/);
});
