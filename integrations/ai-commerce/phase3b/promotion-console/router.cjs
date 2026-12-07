"use strict";
const express=require("express");
const {fail}=require("../../promotions/rules.cjs");
function createRouter({console:service,resolveProof}){
  if(!service||typeof resolveProof!=="function")throw fail("SERVER_ADMIN_PROOF_RESOLVER_REQUIRED");
  const router=express.Router();
  router.use((req,res,next)=>{res.set("Cache-Control","no-store, max-age=0");res.set("Pragma","no-cache");next();});
  router.use(express.json({limit:"32kb",strict:true}));
  router.use(async(req,res,next)=>{try{res.locals.promotionProof=await resolveProof(req);if(!res.locals.promotionProof)throw fail("AUTHENTICATED_ADMIN_REQUIRED",401);next();}catch(e){next(e);}});
  const route=fn=>async(req,res,next)=>{try{res.json(await fn(req,res.locals.promotionProof));}catch(e){next(e);}};
  router.get("/",route((req,p)=>service.list(p,{...(req.query.limit!==undefined?{limit:Number(req.query.limit)}:{}),...(req.query.afterId!==undefined?{afterId:req.query.afterId}:{})})));
  router.get("/audit",route((req,p)=>service.audit(p,{...(req.query.ruleId!==undefined?{ruleId:req.query.ruleId}:{}),...(req.query.limit!==undefined?{limit:Number(req.query.limit)}:{})})));
  router.get("/:id",route((req,p)=>service.get(p,req.params.id)));
  router.post("/",route((req,p)=>service.create(p,req.body)));
  router.put("/:id",route((req,p)=>{
    if(req.body && Object.hasOwn(req.body,"id"))throw fail("INVALID_PROMOTION_EDIT");
    return service.update(p,{...req.body,id:req.params.id});
  }));
  router.use((req,res)=>res.status(404).json({error:"PROMOTION_ROUTE_NOT_AVAILABLE"}));
  router.use((err,req,res,next)=>{
    const known=typeof err.code==="string"&&/^[A-Z_]+$/.test(err.code),status=err.type==="entity.too.large"?413:err instanceof SyntaxError?400:known?err.statusCode||422:500;
    res.status(status).json({error:status===413?"PAYLOAD_TOO_LARGE":status===400?"INVALID_JSON":known?err.code:"PROMOTION_CONSOLE_FAILED"});
  });return router;
}
module.exports={createRouter};
