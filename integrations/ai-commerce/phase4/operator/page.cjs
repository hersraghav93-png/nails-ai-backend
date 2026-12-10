"use strict";
const express=require("express"),path=require("node:path");
function createOperatorPageRouter(){const r=express.Router();r.use((req,res,next)=>{res.set({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});next();});
for(const [route,file] of [["/","operator.html"],["/operator.js","operator.js"],["/operator.css","operator.css"]])r.get(route,(req,res)=>res.sendFile(path.join(__dirname,file)));return r;}
module.exports={createOperatorPageRouter};
