"use strict";
const express=require("express");
const {optionalAuth}=require("../../../../src/middleware/auth");
const {fail}=require("../../promotions/rules.cjs");
function createCommerceRouter({service,authenticate=optionalAuth}){
 const r=express.Router();r.use((req,res,next)=>{res.set("Cache-Control","no-store");next();});r.use(express.json({limit:"24kb",strict:true}));r.use(authenticate);
 const run=method=>async(req,res,next)=>{try{const proof=service.issueOwnerProof({userId:req.user?.id,sessionToken:req.get("x-cart-session")});res.json(await service[method](proof,req.body));}catch(e){next(e);}};
 r.post("/quote",run("quote"));r.post("/checkout",run("checkout"));
 r.use((req,res)=>res.status(404).json({error:"COMMERCE_ROUTE_NOT_AVAILABLE"}));
 r.use((e,req,res,next)=>{const known=/^[A-Z_]{3,80}$/.test(e.code||"");res.status(e.type==="entity.too.large"?413:e.statusCode||400).json({error:known?e.code:e.type==="entity.too.large"?"PAYLOAD_TOO_LARGE":"COMMERCE_REQUEST_REJECTED"});});return r;
}
module.exports={createCommerceRouter};
