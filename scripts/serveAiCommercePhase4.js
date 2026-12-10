'use strict';
require('./withDisposableCheckoutDb').verifyFixture();
const {closePool}=require('../src/db/pool');
async function main(){const instance=await require('../integrations/ai-commerce/phase4/server.cjs').start();let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;clearTimeout(expiry);await instance.close();await closePool();};const expiry=setTimeout(stop,55*60*1000);expiry.unref();process.once('SIGINT',stop);process.once('SIGTERM',stop);}
main().catch(async()=>{console.error('PHASE4_PREVIEW_START_FAILED');process.exitCode=1;await closePool();});
