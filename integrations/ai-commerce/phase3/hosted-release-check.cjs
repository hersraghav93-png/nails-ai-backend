"use strict";
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{load}=require('cheerio');
async function main(){
 const r=await fetch('https://nailsbydivya.store/',{signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error('WEBSITE_READ_FAILED');
 const html=await r.text(),dom=load(html);const local=fs.readFileSync(path.resolve(__dirname,'../../../../../nailsbydivya/nailsbydivya-catalogue-release/index.html'),'utf8');
 const response=await fetch('https://nails-ai-backend.onrender.com/api/products/publication',{signal:AbortSignal.timeout(90000)});if(!response.ok)throw Error('PUBLICATION_READ_FAILED');const publication=await response.json();
 const report={at:new Date().toISOString(),websiteStatus:r.status,canonical:dom('link[rel=canonical]').attr('href'),liveHtmlSha256:crypto.createHash('sha256').update(html).digest('hex'),localHtmlSha256:crypto.createHash('sha256').update(local).digest('hex'),exactMatch:html===local,lineEndingNormalizedMatch:html.replace(/\r\n/g,'\n')===local.replace(/\r\n/g,'\n'),advertisedPercentOrB2G1:/10%|15%|buy 2|get 1 free/i.test(dom('body').text()),shippingPhrases:dom('body').text().match(/.{0,50}(Delivery:|Confirmed separately|Items total|delivery charge).{0,85}/gi)?.slice(0,8),publicationCount:publication.products?.length,prices:[...new Set(publication.products?.map(p=>p.effectivePrice))]};
 console.log(JSON.stringify(report,null,2));return report;
}
if(require.main===module)main().catch(e=>{console.error(['WEBSITE_READ_FAILED','PUBLICATION_READ_FAILED'].includes(e.message)?e.message:'HOSTED_RELEASE_CHECK_FAILED');process.exitCode=1;});
module.exports={main};
