// Only local metadata and temporary fixture bytes. Do not import the publisher here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { deltaAssets, publicTag, releaseInfo, verifyRemoteAsset } from './delta-assets.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const target = Buffer.alloc(4096, 2);
const actual = {version:'1.1.14', versionCode:10120, packageName:'app.modelhub',
  signerSha256:hash('public'), size:target.length, sha256:hash(target)};
const url = tag => 'https://github.com/xuyuan985-star/model-hub/releases/download/'+tag+'/modelhub.apk';
const meta = {...actual, tag:'v1.1.14', apkName:'modelhub.apk', apkUrl:url('v1.1.14'), notes:'更新功能及修复问题'};

test('full releases include parseable updater metadata and preserve historic tag exceptions', async () => {
  const info = releaseInfo(meta, actual.version, actual);
  assert.equal(info.title, '灵搭 1.1.14（10120）');
  assert.equal(info.tag, 'v1.1.14');
  assert.equal(info.body, meta.notes+'\n\nversionCode 10120\nSHA256 '+actual.sha256);
  assert.deepEqual(releaseInfo({...meta,notes:info.body}, actual.version, actual),info);
  for (const [version,versionCode] of [['1.1.8',10112],['1.1.9',10114]]) {
    const tag=publicTag(version,versionCode);
    assert.equal(tag, version);
    assert.equal(releaseInfo({...meta,version,versionCode,tag,apkUrl:url(tag)},version,
      {...actual,version,versionCode}).tag,version);
  }
  const missing = path.join(tmpdir(),'does-not-need-a-delta-folder');
  for (const full of [meta,{...meta,patches:[]}]) {
    assert.deepEqual(await deltaAssets(missing,full,actual.version,actual.size,actual.sha256),[]);
  }
});

test('full and delta releases fail closed on stale metadata, bad notes and device builds', async () => {
  for (const change of [{version:'1.1.13'}, {tag:'v1.1.13'}, {packageName:'app.modelhub.trial'},
    {benchmarkOnly:true}, {prerelease:true}, {draft:true}, {size:0}, {sha256:hash('other')},
    {signerSha256:''}, {apkUrl:url('v1.1.13')}, {apkName:'private.apk'}, {patches:'bad'},
    {versionCode:0}, {patches:null}, {patches:Array(13).fill({})}]) {
    const bad={...meta,...change};
    assert.throws(()=>releaseInfo(bad,actual.version,actual));
    await assert.rejects(deltaAssets('.',bad,actual.version,actual.size,actual.sha256),/清单与当前公测包不一致/);
  }
  for (const notes of ['', '  ', '（发版前手动补充发布说明）', '### 模型行情 v1.1.6',
    '灵搭 1.1.13', 'versionCode 10119', 'SHA256 '+hash('previous')]) {
    assert.throws(()=>releaseInfo({...meta,notes},actual.version,actual));
  }
  for (const change of [{version:'1.1.13'},{versionCode:10121},{packageName:'app.modelhub.trial'},
    {signerSha256:hash('other')},{sha256:hash('different')},{size:actual.size+1}]) {
    assert.throws(()=>releaseInfo(meta,actual.version,{...actual,...change}));
  }
  assert.throws(()=>releaseInfo({...meta,versionCode:10121}, actual.version, {...actual,versionCode:10121}));
});

function patch(source) {
  const fromSha256=hash(source);
  const header=Buffer.alloc(88);
  header.write('LDAPK01\n');
  header.writeBigUInt64BE(BigInt(source.length),8);
  header.writeBigUInt64BE(BigInt(target.length),16);
  header.write(fromSha256,24,'hex');
  header.write(actual.sha256,56,'hex');
  const add=Buffer.alloc(5);
  add[0]=2;
  add.writeUInt32BE(target.length,1);
  const bytes=Buffer.concat([header,gzipSync(Buffer.concat([add,target,Buffer.from([0])]))]);
  const name='delta-10119-'+fromSha256.slice(0,16)+'-'+actual.sha256.slice(0,16)+'.ldp';
  return {bytes, record:{format:'ld-apk-v1', fromVersion:'1.1.13', fromVersionCode:10119,
    fromSize:source.length, fromSha256, size:bytes.length, sha256:hash(bytes),name}};
}

test('same-code builds stay distinct, patch bytes and both APK identities must agree',async t=>{
  const folder=await mkdtemp(path.join(tmpdir(),'lingda-assets-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const a=patch(Buffer.alloc(600,1)), b=patch(Buffer.alloc(600,3));
  const deploy=async (patches, staged=patches)=>{
    await writeFile(path.join(folder,'latest.json'),JSON.stringify({...meta,notes:'另行编辑说明',patches:staged}));
    return deltaAssets(folder,{...meta,patches},actual.version,actual.size,actual.sha256);
  };
  for(const item of [a,b]) await writeFile(path.join(folder,item.record.name),item.bytes);
  const good=await deploy([a.record,b.record]);
  assert.deepEqual(good.map(p=>p.name),[a.record.name,b.record.name]);
  await assert.rejects(deploy([a.record],[b.record]),/补丁列表/);
  await assert.rejects(deploy([a.record,a.record]),/重复/);
  for(const change of [{fromSize:0},{fromVersion:''},{fromVersionCode:actual.versionCode},
    {name:'../other.ldp'},{format:'foreign'},{size:0},{sha256:hash('bad')}]) {
    await assert.rejects(deploy([{...a.record,...change}]));
  }
  for(const offset of [0,8,16,24,56,88]){
    const bytes=Buffer.from(a.bytes);
    bytes[offset]^=1;
    await writeFile(path.join(folder,a.record.name),bytes);
    await assert.rejects(deploy([{...a.record,sha256:hash(bytes)}]),/补丁头/);
  }
  await assert.rejects(deploy([a.record]),/未通过校验/);
});

test('same-name remote assets are reusable only if uploaded and byte-identical',()=>{
  const expected={name:'modelhub.apk',size:actual.size,sha256:actual.sha256};
  const remote={name:expected.name,size:expected.size,state:'uploaded',digest:'sha256:'+expected.sha256};
  verifyRemoteAsset(remote,expected);
  for (const change of [{state:'starter'},{name:'other.apk'},{size:1},{digest:null},{digest:'sha256:'+hash('other')}]) {
    assert.throws(()=>verifyRemoteAsset({...remote,...change},expected));
  }
});
