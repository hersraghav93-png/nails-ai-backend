"use strict";
// Trusted supervisor only. Never import this module inside Hermes/AppContainer.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.join(process.env.LOCALAPPDATA, 'NBD-AI-Commerce', 'phase3');
function readSecret(name) {
  const r = spawnSync('pwsh', ['-NoProfile','-File',path.join(__dirname,'private-store.ps1'),'-Action','Read','-Name',name], {encoding:'utf8',windowsHide:true,env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,LOCALAPPDATA:process.env.LOCALAPPDATA,USERPROFILE:process.env.USERPROFILE}});
  if(r.status!==0 || !r.stdout) throw Error('NBD_PRIVATE_SECRET_UNAVAILABLE');
  return r.stdout.trim();
}
function databaseUrl() { return 'postgresql://nbd_ai_test_owner:'+encodeURIComponent(readSecret('pgPassword'))+'@127.0.0.1:55483/nbd_ai_test_phase3'; }
function config() {
  return require('../config.cjs').validate({mode:'dry-run', identityKey:readSecret('identityKey'),toolKey:readSecret('toolKey'),opsKey:readSecret('opsKey'),dataKey:Buffer.from(readSecret('dataKey'),'base64'),backendOrigin:'https://nails-ai-backend.onrender.com',testBindings:[{channel:'whatsapp',accountId:'1415796158291311',subjectId:'917307622189'}],meta:{whatsapp:{businessAccountId:'1662536298655967',appSecret:readSecret('appSecret'),verifyToken:readSecret('verifyToken')}}});
}
function writeTunnelConfig() {
  const credentials=path.join(root,'tunnel','credentials.json'); const v=JSON.parse(fs.readFileSync(credentials));
  if(v.TunnelID!=='3b5b6113-4ce4-4cb1-9d3b-422f5f1ede74')throw Error('TUNNEL_MISMATCH');
  const text=`tunnel: ${v.TunnelID}\ncredentials-file: ${JSON.stringify(credentials)}\nmetrics: 127.0.0.1:8851\nno-autoupdate: true\nloglevel: fatal\ningress:\n  - hostname: commerce-test.nailsbydivya.store\n    service: http://127.0.0.1:8850\n    originRequest:\n      httpHostHeader: commerce-test.nailsbydivya.store\n  - service: http_status:404\n`;
  fs.writeFileSync(path.join(root,'tunnel','config.yml'),text);
}
module.exports={root,readSecret,databaseUrl,config,writeTunnelConfig};
