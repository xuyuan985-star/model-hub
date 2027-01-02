// node tools/test-update-sources.cjs [extracted-1.1.7-js extracted-10111-js]
'use strict';
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const script = require.resolve('../web/js/update.js');
const repo = 'https://github.com/xuyuan985-star/model-hub/releases/download/';
const signer = '9'.repeat(64), hash = 'a'.repeat(64);
function manifest(version,versionCode,tag='v'+version) {
  return {packageName:'app.modelhub',version,tag,versionCode,size:562000000,sha256:hash,
    signerSha256:signer,apkName:'modelhub.apk',apkUrl:repo+tag+'/modelhub.apk'};
}
function api(m) {
  return {tag_name:m.tag,body:'versionCode '+m.versionCode,assets:[{name:m.apkName,size:m.size,
    digest:'sha256:'+m.sha256,browser_download_url:m.apkUrl}]};
}
function client(code,reply,file=script,trial=false,info={}) {
  const calls=[], requests=[], queue=new Map(), local=new Map();
  let state={}, pending=null, deadlines=0;
  const Core={info:{packageName:'app.modelhub'+(trial?'.trial':''),version:code===10110?'1.1.7':code<10113?'1.1.8':'1.1.9',
    versionCode:code,updateSigner:signer,...info},store:{get(){return pending;},set(_,obj){pending=obj;},del(){pending=null;}},settings:{},emit(){},
    async net(url) {
      const host=new URL(url).hostname;calls.push(host);
      const data=await reply(host,url);
      if(data && data.httpStatus!==undefined)return {status:data.httpStatus};
      return {status:data?200:404,body:typeof data==='string'?data:JSON.stringify(data)};
    }};
  const window={Core,document:{addEventListener(){}},
    localStorage:{setItem:(k,v)=>local.set(k,v),getItem:k=>local.get(k),removeItem:k=>local.delete(k)},
    Native:{updateRequest(j){requests.push(JSON.parse(j));return true;},updateState(){return JSON.stringify(state);}}};
  // Compress only the independent probe deadline. Do not start real Android polling.
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{window,
    clearTimeout(id){if(queue.has(id))queue.delete(id);else clearTimeout(id);},
    setTimeout(fn,t){
      if([2500,12000,45000].includes(t)){queue.set(t,fn);return t;}
      return t===8500?setTimeout(()=>{deadlines++;fn();},140):t===4000?setTimeout(fn,50):0;
    }});
  return {u:window.Update,calls,requests,queue,local,deadlines:()=>deadlines,setState(v){state=v;},cache(v){pending=v;}};
}
const before=manifest('1.1.7',10110), initial=manifest('1.1.8',10111);
const hot=manifest('1.1.8',10112,'1.1.8');
const patch={format:'ld-apk-v1',fromVersion:'1.1.8',fromVersionCode:10111,fromSize:552000000,
  fromSha256:'c'.repeat(64),size:1234567,sha256:'d'.repeat(64),
  name:'delta-10111-cccccccccccccccc-aaaaaaaaaaaaaaaa.ldp'};
const gh='api.github.com',raw='raw.githubusercontent.com',cf='testingcf.jsdelivr.net';
(async()=>{
  for(const [i,file] of process.argv.slice(2,4).entries()){
    const old=client(10110+i,h=>h===gh?api(i?hot:initial):h===cf?(i?initial:before):null,file);
    assert.equal((await old.u.check()).newer,false);
    assert(!old.calls.includes(gh));
    console.log('Reproduced stale CF result before GitHub',10110+i);
  }
  for(const current of [10110,10111]){
    const best=current===10110?initial:hot;
    const check=client(current,async h=>{
      if(h===gh){await new Promise(r=>setTimeout(r,22));return api(best);}
      if(h===cf)return current===10110?before:initial;
      if(h===raw)throw Error('offline');
      return '{';
    });
    const first=check.u.check();
    assert.equal(first,check.u.check());
    const selected=await first;
    assert.equal(new Set(check.calls).size,6);assert.equal(check.calls.length,7);assert.equal(check.calls.filter(h=>h===raw).length,2);
    assert(selected.newer && selected.versionCode===best.versionCode);
    assert.equal(check.requests.length,0);
  }
  const higher=manifest('1.1.10',10116);
  const meta=client(10111,h=>({
    [gh]:api(initial),[raw]:manifest('1.1.9',10113),[cf]:higher,
    'gh-proxy.org':{...manifest('9.9.9',99999),sha256:'bad'},
    'gh-proxy.com':{...manifest('9.9.8',99998),apkUrl:'https://example.org/modelhub.apk'},
    'fastly.jsdelivr.net':{...manifest('9.9.7',99997),signerSha256:'0'.repeat(64)}
  })[h]);
  assert.equal((await meta.u.check()).tag,'1.1.10');
  const delta=client(10111,h=>h===gh?api(hot):h===raw?{...hot,patches:[patch]}:initial);
  assert.equal((await delta.u.check()).isPatch,true);
  assert.equal(delta.requests.length,1);assert.equal(delta.requests[0].mode,'delta');
  assert.equal(delta.requests[0].patches[0].urls.at(-1),repo+hot.tag+'/'+patch.name);
  const transient=client(10111,(host,url)=>{
    if(host===gh)return api(hot);
    if(host===raw)return url.includes('retry=1')?{...hot,patches:[patch]}:{httpStatus:0};
    return null;
  });
  assert.equal((await transient.u.check()).versionCode,10112);
  assert.equal(transient.calls.filter(h=>h===raw).length,2);
  assert.equal(transient.requests.length,1);
  assert.equal(transient.requests[0].mode,'delta');
  const stalled=client(10111,(host,url)=>{
    if(host===gh)return api(hot);
    if(host===raw && url.includes('retry=1'))return {...hot,patches:[patch]};
    return new Promise(()=>{});
  });
  const fast=await stalled.u.check();
  assert.equal(stalled.deadlines(),0);
  assert(fast && fast.newer && stalled.requests.length===1);
  assert.equal(stalled.requests[0].mode,'delta');
  const confirmed=client(10111,h=>h===gh?api(hot):h===raw?{...hot,patches:[patch]}:higher);
  assert.equal((await confirmed.u.check()).versionCode,hot.versionCode);
  assert.equal(confirmed.requests.length,1);
  const rejected=client(10111,()=>({httpStatus:429}));
  assert.equal(await rejected.u.check(),null);
  assert.equal(rejected.calls.length,6);
  const down=client(10111,()=>({httpStatus:503}));
  assert.equal(await down.u.check(),null);
  assert.equal(down.calls.length,8);
  const stale={...hot,patches:[patch]};
  const release=api({...hot,sha256:'e'.repeat(64)});
  const mismatch=client(10111,h=>h===gh?release:stale);
  assert.equal((await mismatch.u.check()).sha256,'e'.repeat(64));
  assert.equal(mismatch.requests.length,0);
  console.log('PASS one read retry for timeout/503, hung mirrors, 429, no patch on conflicting release digest');
  const recoverable=client(10111,h=>h===gh?api(hot):{...hot,patches:[patch]});
  recoverable.setState({sha:hash,state:'failed',downloaded:231,delta:true,recoverable:true});
  await recoverable.u.check();
  let attempts=1;
  for (const delay of [2500,12000,45000]){
    recoverable.u.resume();
    assert.equal(recoverable.requests.length,attempts);
    assert.deepEqual([...recoverable.queue.keys()],[delay]);
    const fire=recoverable.queue.get(delay);
    recoverable.queue.delete(delay);
    fire();attempts++;
  }
  recoverable.u.resume();
  assert.equal(recoverable.requests.length,4);
  assert.equal(recoverable.queue.size,0);
  assert.match(recoverable.u.problem,/自动重试已停止/);
  assert.equal(recoverable.u.record.downloaded,231);
  recoverable.setState({sha:hash,state:'downloading',downloaded:231,delta:true});
  recoverable.u.start();
  assert.equal(recoverable.requests.length,5);
  assert(recoverable.requests.every(r=>r.mode==='delta'&&!r.urls));
  const controlled=client(10111,h=>h===gh?api(hot):{...hot,patches:[patch]});
  controlled.setState({sha:hash,state:'failed',downloaded:231,delta:true,recoverable:true});
  await controlled.u.check();
  assert(controlled.u.retryPending());
  controlled.u.pauseRetry();
  controlled.u.autoCheck(true);
  controlled.u.resume();
  assert.equal(controlled.queue.size,0);
  assert.equal(controlled.requests.length,1);
  assert.equal(controlled.u.record.downloaded,231);
  assert.equal(controlled.local.get('update.pause'),hash);
  assert(!controlled.u.retryPending());
  const sameCache=client(10111,()=>null);
  sameCache.cache({...initial,tag:'1.1.9',rawTag:'v1.1.9',newer:true,apk:{name:'modelhub.apk',url:repo+'v1.1.9/modelhub.apk'}});
  sameCache.u.restorePending();
  assert.equal(sameCache.requests.length,0);
  assert.equal(sameCache.u.latest,null);
  console.log('PASS bounded 2.5s/12s/45s patch retries, resume and progress retention, same-code cache rejected');
  const off=client(10111,h=>h===gh?new Promise(()=>{}):h===cf?initial:null);
  assert.equal(await off.u.check(),null);assert(off.u.error);
  assert.equal(await client(10111,()=>before).u.check(),null);
  const trial=client(10111,()=>hot,script,true);
  assert.equal(await trial.u.check(),null);assert.equal(trial.calls.length,0);
  const latest=client(10112,h=>h===gh?api(hot):initial);
  assert.equal((await latest.u.check()).newer,false);
  // Two signed APKs share 10113. Preserve both candidates until Android hashes the installed file.
  const {publicTag,deltaAssets}=await import('./delta-assets.mjs');
  for (const [name,code,expected] of [['1.1.8',10111,'v1.1.8'],['1.1.8',10112,'1.1.8'],
    ['1.1.9',10113,'v1.1.9'],['1.1.9',10114,'1.1.9'],['1.1.10',10116,'v1.1.10']]) {
    assert.equal(publicTag(name,code),expected);
  }
  const original={...manifest('1.1.9',10113),sha256:'b'.repeat(64)};
  const fixed=manifest('1.1.9',10114,publicTag('1.1.9',10114));
  const variants=['b','c'].map((c,i)=>({
    ...patch,fromVersion:'1.1.9',fromVersionCode:10113,fromSha256:c.repeat(64),
    name:'delta-10113-'+c.repeat(16)+'-'+hash.slice(0,16)+'.ldp',size:32768+i,sha256:String(i).repeat(64)
  }));
  fixed.patches=[patch,...variants];
  await assert.rejects(deltaAssets('.', {...fixed,apkUrl:original.apkUrl},fixed.version,fixed.size,hash),
    /清单与当前公测包不一致/);
  const recover=client(10113,h=>h===raw?fixed:h===gh?api(fixed):original);
  const candidate=await recover.u.check();
  assert(candidate.newer && candidate.isPatch && candidate.versionCode===10114);
  assert.equal(recover.requests.length,1);
  const req=recover.requests[0];
  assert(req.auto && req.mode==='delta' && !req.urls);
  assert.deepEqual(req.patches.map(x=>x.fromSha256),variants.map(x=>x.fromSha256));
  for (const p of req.patches) assert.equal(p.urls.at(-1),repo+'1.1.9/'+p.name);
  const sameCode=client(10113,()=>({...original,sha256:'f'.repeat(64)}));
  assert.equal((await sameCode.u.check()).newer,false);
  assert.equal(sameCode.requests.length,0);
  const updated=client(10114,h=>h===raw?fixed:original);
  assert.equal((await updated.u.check()).newer,false);
  assert.equal(updated.requests.length,0);
  console.log('PASS 10113 variants -> 10114, cached mirrors, no same-code upgrade or full download');
  console.log('PASS 6 sources, stale first, numeric rank, same-version hotfix, safe patch choice, timeout, invalid records and private isolation');
})().catch(e=>{console.error(e);process.exitCode=1});
