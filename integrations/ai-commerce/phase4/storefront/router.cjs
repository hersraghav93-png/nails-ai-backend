"use strict";
const fs=require("node:fs"),path=require("node:path"),express=require("express");
const {load}=require("cheerio");
const {fault}=require("../../config.cjs");
const HERE=__dirname;
const MIME={".js":"application/javascript",".css":"text/css",".html":"text/html"};
function loopback(value){const u=new URL(value);if(u.protocol!=="http:"||!["localhost","127.0.0.1","[::1]"].includes(u.hostname)||u.origin!==value)throw fault("LOOPBACK_FIXTURE_REQUIRED");return u.origin;}
function transformHtml(source,{widget=true}={}){
  const $=load(source,{decodeEntities:false});
  // Modify a response copy only. No storefront source file is written.
  $("#divv-floating-trigger,#divv-widget-overlay,#divv-widget-modal").remove();
  $('script[src*="firebasejs/"],link[href*="fonts.googleapis.com"],link[href*="fonts.gstatic.com"]').remove();
  $('script[src$="release-guard.js"],script[src^="/release-guard.js?"]').remove();
  $("head").prepend('<script src="/nbd-commerce/boundary.js"></script>');
  $("a[href^='https://nailsbydivya.store/']").each((_,n)=>{const href=$(n).attr("href");$(n).attr("href",new URL(href).pathname+new URL(href).search+new URL(href).hash);});
  $("body").append('<script defer src="/nbd-commerce/cart-loader.js"></script>');
  if(widget)$("body").append('<script defer src="/nbd-commerce/loader.js"></script>');
  return $.html();
}
function transformScript(source,name){
  if(name==="script.js")return source.replace(/\binitDivvStylist\(\);/g,"/* Old Divv init suppressed in isolated Phase 4 response. */");
  if(name==="firebase-config.js")return source+"\nwindow.NAILS_CONFIG={...(window.NAILS_CONFIG||{}),apiUrl:location.origin+'/fixture',firebase:null,firebaseError:'Provider sign-in is disabled in this isolated test.'};\n";
  if(name==="account-api.js")return source.replace('if (typeof window !== \'undefined\' && window.NBD_RELEASE_PREVIEW) throw new Error(\'Live commerce is disabled on this release preview.\');',"/* Fixture-only boundary supplied by isolated server. */");
  return source;
}
function createStorefrontRouter({frontendRoot,artifactRoot,fixtureOrigin,fetcher=fetch}={}){
  fixtureOrigin=loopback(fixtureOrigin);
  frontendRoot=fs.realpathSync(frontendRoot);
  const generated=path.join(frontendRoot,"catalogue","out","release-candidate");
  const root=fs.realpathSync(artifactRoot|| (fs.existsSync(path.join(generated,"index.html"))?generated:frontendRoot));
  if(root!==frontendRoot&&!root.startsWith(frontendRoot+path.sep))throw fault("STOREFRONT_ARTIFACT_SCOPE_REQUIRED");
  const router=express.Router();
  router.use((req,res,next)=>{
    if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress))return res.status(403).json({error:"LOCAL_STOREFRONT_ONLY"});
    const host=req.get("host")||"";if(!/^(127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(host)||(req.get("origin")&&req.get("origin")!=="http://"+host))return res.status(403).json({error:"LOCAL_STOREFRONT_ONLY"});
    res.set({"X-Robots-Tag":"noindex, nofollow","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"same-origin",
      "Content-Security-Policy":"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"});
    next();
  });
  router.get("/nbd-commerce/:asset",(req,res)=>{
    const map={"boundary.js":"boundary.js","loader.js":"loader.js","widget.js":"widget.js","widget.css":"widget.css","cart-loader.js":"cart-loader.js","checkout-bridge.js":"../commerce/storefront.js"};const file=map[req.params.asset];
    if(!file)return res.status(404).end();res.type(MIME[path.extname(file)]).send(fs.readFileSync(path.join(HERE,file),"utf8"));
  });
  router.use("/fixture",express.raw({type:()=>true,limit:"96kb"}));
  router.use("/fixture",async(req,res)=>{
    const raw=req.url;
    if(!/^\/api\/(products|services|cart|orders|checkout|bookings|auth|customer|analytics)(?:[/?]|$)/.test(raw)||/%(?:2e|2f|5c)|\\/i.test(raw)||!['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(req.method))return res.status(403).json({error:"FIXTURE_ROUTE_NOT_ALLOWED"});
    const target=new URL(raw,fixtureOrigin);if(target.origin!==fixtureOrigin)return res.status(403).json({error:"FIXTURE_ROUTE_NOT_ALLOWED"});
    const headers={Accept:"application/json"};
    for(const name of ["content-type","authorization","x-cart-session","idempotency-key","x-checkout-key"])if(req.get(name))headers[name]=req.get(name);
    try{
      const response=await fetcher(target.href,{method:req.method,headers,body:["GET","HEAD"].includes(req.method)?undefined:req.body,redirect:"error",signal:AbortSignal.timeout(20000)});
      if(response.headers.get("x-cart-session"))res.set("X-Cart-Session",response.headers.get("x-cart-session"));
      const reader=response.body?.getReader(),parts=[];let size=0;
      if(reader)try{while(true){const p=await reader.read();if(p.done)break;size+=p.value.length;if(size>2097152)throw fault("FIXTURE_RESPONSE_LIMIT");parts.push(Buffer.from(p.value));}}finally{await reader.cancel().catch(()=>{});}
      res.status(response.status).type(response.headers.get("content-type")?.includes("application/json")?"application/json":"text/plain").send(Buffer.concat(parts));
    }catch{return res.status(503).json({error:"LOCAL_FIXTURE_UNAVAILABLE"});}
  });
  router.get("/release-guard.js",(req,res)=>res.type("js").send(fs.readFileSync(path.join(HERE,"boundary.js"),"utf8")));
  router.get("/commercial-status",(req,res)=>res.json({status:"isolated_fixture",publicationReady:true,commerceEnabled:true}));
  router.use(async(req,res,next)=>{
    if(!["GET","HEAD"].includes(req.method))return res.status(405).json({error:"STOREFRONT_READ_ONLY"});
    let relative;try{relative=decodeURIComponent(req.path).replace(/^\/+/,"");}catch{return res.status(400).end();}
    if(relative.split(/[\\/]/).some(p=>p===".."||p.startsWith("."))||/^(admin(?:[./]|$)|catalogue(?:[\/]|$)|_worker|_headers|_routes|_redirects)/i.test(relative))return res.status(404).end();
    if(!relative||relative.endsWith("/"))relative+="index.html";
    let file=path.resolve(root,relative);
    if(!file.startsWith(root+path.sep))return res.status(404).end();
    try{
      // Generated release pages use optimized images; verified API image facts
      // may retain the original owning asset path. Serve that asset read-only.
      let scope=root;if(!fs.existsSync(file)&&relative.startsWith("assets/")){file=path.resolve(frontendRoot,relative);scope=frontendRoot;}
      const real=await fs.promises.realpath(file);if(!real.startsWith(scope+path.sep))return res.status(404).end();
      const stat=await fs.promises.stat(real);if(!stat.isFile())return next();
      const ext=path.extname(real).toLowerCase();
      if(ext===".html")return res.type("html").send(transformHtml(await fs.promises.readFile(real,"utf8"),{widget:req.query.nbd_widget!=="off"}));
      if(ext===".js")return res.type("js").send(transformScript(await fs.promises.readFile(real,"utf8"),path.basename(real)));
      if(!/\.(?:css|png|jpe?g|webp|avif|gif|svg|ico|woff2?|ttf|json|txt|xml|webmanifest)$/i.test(real))return res.status(404).end();
      return res.sendFile(real,{headers:{"Cache-Control":"no-store"}});
    }catch{return res.status(404).end();}
  });
  router.use((err,req,res,next)=>{if(res.headersSent)return next(err);res.status(err.status===413?413:400).json({error:err.status===413?"FIXTURE_PAYLOAD_LIMIT":"STOREFRONT_REQUEST_REJECTED"});});
  router.storefrontInfo={root,sourceRoot:frontendRoot,fixtureOrigin,productionChanged:false};
  return router;
}
module.exports={createStorefrontRouter,transformHtml,transformScript};
