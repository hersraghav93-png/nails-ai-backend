"use strict";
const express=require("express"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path");
const {PromotionConsole}=require("./index.cjs");
const {createRouter}=require("./router.cjs");
const {fail}=require("../../promotions/rules.cjs");

async function serveFixture({pool,identityKey,ttlMs=120000}={}){
  // Stronger than a database-name check: verifies this exact disposable cluster's
  // temp-directory/postmaster PID/port and the stripped provider environment.
  require("../../../../scripts/withDisposableCheckoutDb").verifyFixture();
  const target=pool?.options||{};
  if(target.connectionString||target.host!==process.env.PGHOST||String(target.port)!==process.env.PGPORT||target.database!==process.env.PGDATABASE||target.user!==process.env.PGUSER)throw fail("DISPOSABLE_FIXTURE_POOL_MISMATCH",403);
  if(!Number.isInteger(ttlMs)||ttlMs<1000||ttlMs>300000)throw fail("INVALID_FIXTURE_DURATION");
  for(const [schema,file] of [["nbd_promotions","../../promotions.sql"],["nbd_promotion_console","schema.sql"]]){
    if(!(await pool.query("SELECT to_regnamespace($1) AS ns",[schema])).rows[0].ns)await pool.query(fs.readFileSync(path.resolve(__dirname,file),"utf8"));
  }
  const admin=(await pool.query("INSERT INTO users(email,email_verified_at)VALUES($1,now()) RETURNING id",["disposable-promotion-"+crypto.randomUUID()+"@example.invalid"])).rows[0].id;
  await pool.query("INSERT INTO user_roles(user_id,role_id)VALUES($1,'super_operator')",[admin]);
  const service=new PromotionConsole({pool,identityKey:identityKey||crypto.randomBytes(32).toString("hex")});
  const secret=crypto.randomBytes(32).toString("hex"),proof=service.issueProof({userId:admin,sessionId:crypto.randomUUID()}),app=express();
  let origin,cookieName,closed=false,timer;
  const expiresAt=Date.now()+ttlMs;
  const authenticated=req=>typeof req.headers.cookie==="string"&&req.headers.cookie.split(";").some(v=>v.trim()===cookieName+"="+secret);
  app.disable("x-powered-by");
  app.use((req,res,next)=>{
    res.set({"Cache-Control":"no-store, max-age=0","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
      "Content-Security-Policy":"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
    if(closed||Date.now()>=expiresAt)return res.status(410).json({error:"DISPOSABLE_FIXTURE_EXPIRED"});
    if(req.socket.remoteAddress!=="127.0.0.1"||req.headers.host!==new URL(origin).host)return res.status(403).json({error:"LOOPBACK_FIXTURE_ONLY"});
    if(req.headers.origin&&req.headers.origin!==origin)return res.status(403).json({error:"FIXTURE_ORIGIN_REJECTED"});
    if(!["GET","HEAD"].includes(req.method)&&req.headers.origin!==origin)return res.status(403).json({error:"FIXTURE_ORIGIN_REQUIRED"});
    next();
  });
  app.get("/",(req,res)=>{
    res.cookie(cookieName,secret,{httpOnly:true,sameSite:"strict",path:"/",maxAge:ttlMs});res.sendFile(path.join(__dirname,"fixture.html"));
  });
  app.get("/fixture.css",(req,res)=>res.sendFile(path.join(__dirname,"fixture.css")));
  app.get("/fixture.js",(req,res)=>res.sendFile(path.join(__dirname,"fixture.js")));
  app.use((req,res,next)=>authenticated(req)?next():res.status(401).json({error:"FIXTURE_BROWSER_SESSION_REQUIRED"}));
  app.get("/fixture",(req,res)=>res.json({synthetic:true,expiresAt:new Date(expiresAt).toISOString(),activationEnabled:false}));
  app.get("/facts",async(req,res)=>{try{res.json(await service.adapters().catalogue());}catch{res.status(503).json({error:"COMMERCIAL_FACTS_UNAVAILABLE"});}});
  app.use("/offers",createRouter({console:service,resolveProof:req=>authenticated(req)?proof:null}));
  app.use((req,res)=>res.status(404).json({error:"DISPOSABLE_FIXTURE_ROUTE_NOT_FOUND"}));
  const server=app.listen(0,"127.0.0.1");await new Promise((resolve,reject)=>{server.once("listening",resolve);server.once("error",reject);});
  origin="http://127.0.0.1:"+server.address().port;cookieName="nbd_promo_fixture_"+server.address().port;
  let finished;const done=new Promise(r=>{finished=r;});
  async function close(){if(closed)return done;closed=true;clearTimeout(timer);service.revokeProof(proof);server.closeIdleConnections?.();await new Promise(r=>server.close(r));finished();return done;}
  timer=setTimeout(()=>{void close();},ttlMs);
  return {origin,expiresAt,close,done};
}
module.exports={serveFixture};
