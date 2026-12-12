'use strict';
// Offline only. Pin the unchanged RC2 frontend and read committed backend blobs
// (independent of Windows checkout line endings). Never update old manifests.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../..');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const git=(args,opts={})=>execFileSync('git',args,{cwd:root,windowsHide:true,maxBuffer:32*1024*1024,...opts});
const backendRC2='977ebfaaf328923dff7b3aa1414bca94c4b43cf59cf9a3576638e0b15fb0195f';
const frontendRC2='1584d0b4f41659f54d1c4ac25ca0ae2418201be692ca13a32639969ff6248dc1';
const baseline='a5acc0177358c8cdda807144a6d9bec5b84c2c8d';
const runtime='integrations/ai-commerce/';
const origin='nails-ai-backend.onrender.com';
function checkFiles(dir,manifest,expected,ignore=[]){
  assert.equal(manifest.artifactHash,expected);
  assert.equal(sha(JSON.stringify(manifest.files)),expected);
  const names=fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>{
    assert.ok(!f.isSymbolicLink());return f.isFile();
  }).map(f=>path.relative(dir,path.join(f.parentPath,f.name)).split(path.sep).join('/')).filter(n=>!ignore.includes(n));
  assert.deepEqual(names.sort(),manifest.files.map(f=>f.name).sort());
  for(const {name,sha256} of manifest.files)assert.equal(sha(fs.readFileSync(path.join(dir,name))),sha256,name);
}
function blobs(source,names){
  const request=names.map(name=>source+':'+name+'\n').join('');
  const raw=git(['cat-file','--batch'],{input:request});
  let pos=0;
  return new Map(names.map(name=>{
    const newline=raw.indexOf(10,pos);
    const header=/^[0-9a-f]{40} blob (\d+)$/.exec(raw.toString('ascii',pos,newline));
    assert.ok(header,'Missing committed file '+name);
    const start=newline+1,end=start+Number(header[1]);pos=end+1;
    assert.equal(raw[end],10);return [name,raw.subarray(start,end)];
  }));
}
function run(source){
  assert.match(source,/^[0-9a-f]{40}$/);
  git(['merge-base','--is-ancestor',baseline,source]);
  const original=require('./ARTIFACT-backend.json'),production=path.join(__dirname,'out/production');
  checkFiles(path.join(__dirname,'out/backend'),original,backendRC2);
  const web=JSON.parse(fs.readFileSync(path.join(production,'candidate-manifest.json')));
  checkFiles(production,web,frontendRC2,['candidate-manifest.json']);
  assert.equal(web.publicPages.length,36);assert.equal(web.files.length,611);
  const webReferences=web.files.filter(f=>/\.(js|html|css|json|xml)$/.test(f.name)&&
    fs.readFileSync(path.join(production,f.name)).includes(origin)).map(f=>f.name);
  assert.deepEqual(webReferences.sort(),['_worker.js','account-api.js','firebase-config.js','release-guard.js']);
  const names=[...original.files.map(f=>f.name),runtime+'phase5/timing.cjs'].sort();
  const data=blobs(source,names),before=blobs(baseline,names);
  const delta=names.filter(n=>!data.get(n).equals(before.get(n)));
  assert.deepEqual(delta,[runtime+'divv2/service.cjs',runtime+'store.cjs']);
  const old=blobs('9388931e9d6a2cf5f6970259f0555b12a7cbbd1f',original.files.map(f=>f.name));
  const changed=names.filter(n=>!old.get(n)?.equals(data.get(n)));
  assert.deepEqual(changed,[runtime+'divv2/service.cjs',runtime+'operator-phase3/fallback.cjs',runtime+'phase5/mount.cjs',runtime+'phase5/timing.cjs',runtime+'store.cjs']);
  // Match the original deployment package's start-only entry point.
  const pkg=JSON.parse(data.get('package.json'));pkg.scripts={start:'node index.js'};
  data.set('package.json',Buffer.from(JSON.stringify(pkg,null,2)));
  const files=names.map(name=>({name,sha256:sha(data.get(name))}));
  const result={source,baseline,artifactHash:sha(JSON.stringify(files)),changedSinceStaging:delta,changedSinceRC2:changed,
    frontend:{artifactHash:frontendRC2,files:web.files.length,publicPages:web.publicPages.length,webReferences},
    backendHost:origin,files};
  const out=path.join(__dirname,'out','regional-'+source.slice(0,12)),dest=path.join(out,'backend');
  if(!fs.existsSync(out)){
    fs.mkdirSync(out);
    for(const [name,bytes] of data){
      const file=path.join(dest,name);fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,bytes,{flag:'wx'});
    }
    fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out,'manifest.json'))),result);
  checkFiles(dest,result,result.artifactHash);
  console.log(JSON.stringify({source,hash:result.artifactHash,files:files.length,frontend:result.frontend,delta,output:path.relative(__dirname,out)}));
}
run(process.argv[2]);
