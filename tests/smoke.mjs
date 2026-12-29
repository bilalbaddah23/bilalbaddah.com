// Run after dotnet publish. Only writes to its own temporary copy.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtemp,cp,readFile,rm } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';

const source=resolve(process.argv[2]||'bin/Release/net10.0/publish');
await Promise.all(['Portfolio.dll','web.config','Content/profile.json'].map(name=>readFile(join(source,name))));
const pub='http://127.0.0.1:5285',local='http://127.0.0.1:5274';
const folder=await mkdtemp(join(tmpdir(),'portfolio-smoke-'));
const children=[];
async function start(url,...args){
  const probe=createServer();
  probe.listen(new URL(url).port,'127.0.0.1');
  await once(probe,'listening');
  await new Promise(resolve=>probe.close(resolve));
  const child=spawn('dotnet',['Portfolio.dll',...args],{
    cwd:folder,windowsHide:true,env:{...process.env,ASPNETCORE_ENVIRONMENT:'Production'}
  });
  children.push(child);
  let log='';
  child.stdout.on('data',b=>log+=b);
  child.stderr.on('data',b=>log+=b);
  for(let i=0;i<100;i++){
    if(child.exitCode!=null)break;
    if(log.includes('Now listening on: '+url))return;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error(log||'Server did not start');
}
try{
  await cp(source,folder,{recursive:true});
  await start(pub,'--urls',pub);
  await start(local,'--local-editor');
  for(const path of ['/','/cv','/assets/knot.webp','/sculpture.js','/assets/inter.woff2','/site.js','/cv.js','/profile']){
    assert.equal((await fetch(pub+path)).status,200,path);
  }
  for(const path of ['/admin','/Content/profile.json','/Content/admin.html','/App_Data/previous.json','/web.config']){
    assert.equal((await fetch(pub+path)).status,404,path);
  }
  assert.equal((await fetch(pub+'/admin/profile',{method:'PUT'})).status,404);
  assert.equal((await fetch(local+'/admin')).status,200);
  const response=await fetch(local+'/profile');
  const data=await response.json(),version=response.headers.get('etag');
  assert.ok(version);
  const send=(payload,origin=local)=>fetch(local+'/admin/profile',{
    method:'PUT',headers:{Origin:origin,'Content-Type':'application/json','If-Match':version},body:JSON.stringify(payload)
  }).then(r=>r.status);
  assert.equal(await send(data,'https://example.org'),403);
  assert.equal(await send({...data,github:'javascript:void(0)'}),400);
  assert.equal(await send({...data,projects:[]}),400);
  assert.equal(await send({...data,name:'Test & Preview'}),200);
  assert.equal(await send(data),409);
  assert.match(await (await fetch(pub)).text(),/Test &amp; Preview/);
  assert.equal((await (await fetch(pub+'/profile')).json()).name,'Test & Preview');
  assert.equal(JSON.parse(await readFile(join(folder,'App_Data/previous.json'),'utf8')).name,data.name);
  console.log('OK: public endpoints, editor isolation, validation, saved profile, escaping, conflict detection and backup.');
}finally{
  for(const child of children){
    if(child.exitCode===null && child.signalCode===null){
      const closed=once(child,'close');child.kill();await closed;
    }
  }
  await rm(folder,{recursive:true,force:true,maxRetries:4,retryDelay:300});
}
