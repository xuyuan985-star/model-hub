// Regenerate the offline install allowlist with Node and npm's semver library.
// node tools/sync-work-market.mjs [directory with index, dsh-go, audit and npm-meta JSON snapshots]
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const require=createRequire(import.meta.url);
let semver;
try { semver=require('semver'); }
catch { semver=require(join(dirname(process.execPath),'node_modules/npm/node_modules/semver')); }

const root=process.argv[2], dsh='0.3.0-rc.2', node='24.22.3';
function snapshot(name){
  if(root)return JSON.parse(readFileSync(join(root,name+'.json'),'utf8'));
  const origin=name==='audit'?'https://ccch1mneyyy.github.io/dsh-go-market/':'https://dl.chimneys.ai/market/';
  return JSON.parse(execFileSync('curl',['-fsSL','--max-time','60','--proto','=https','-A','Lingda-market-sync',origin+name+'.json'],{maxBuffer:16*1024*1024}));
}
const index=snapshot('index'), side=snapshot('dsh-go'), audit=snapshot('audit');
assert(index.format===1 && side.schema===1 && Array.isArray(audit.results));
const reports=new Map(audit.results.map(r=>[r.name,r]));
const packages=root?new Map(snapshot('npm-meta').map(r=>[r.spec,r])):null;
function registry(name,version){
  if(packages){
    const meta=packages.get(name+'@'+version);
    assert(meta,'Missing npm metadata for '+name);
    return meta.verified && meta.hasTarball ? meta : null;
  }
  const url='https://registry.npmjs.org/'+name.replace('/','%2f')+'/'+version;
  const raw=execFileSync('curl',['-sS','--max-time','20','--retry','2','-w','%{http_code}',url],{encoding:'utf8'});
  if(raw.endsWith('404'))return null;
  assert(raw.endsWith('200'),name);
  const meta=JSON.parse(raw.slice(0,-3));
  return {...meta,integrity:meta.dist?.integrity};
}
const surfaces=['composer.actions','composer.tools','session.actions','message.actions'];
const categories={media:'creative',memory:'chat',communication:'link',tools:'productivity',models:'link',fun:'other'};
const names=new Set(), rows=[];
for (const item of index.plugins) {
  const {name,metadata,versions}=item, info=side.plugins[name], scan=reports.get(name);
  assert(/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(name) && !names.has(name), name);
  names.add(name);
  const release=versions.find(v=>v.version===info?.version);
  assert(release && semver.valid(release.version) && scan?.version===release.version &&
    scan.integrity && scan.integrity===info.integrity, 'Inconsistent market snapshots for '+name);
  if(release.source.type!=='npm' || release.source.registry!=='https://registry.npmjs.org/' ||
     scan.status!=='passed' || scan.denials.length || info.risk.level==='high' ||
     info.blockedVersions.some(x=>x===release.version||x.version===release.version))continue;
  const engines=release.engines||{}, tags=metadata.labels||[];
  if((engines.dsh&&!semver.satisfies(dsh,engines.dsh,{includePrerelease:true})) ||
     (engines.node&&!semver.satisfies(node,engines.node)) ||
     (tags.includes('desktop')&&!tags.includes('android')))continue;
  const pkg=registry(name,release.version);
  if(!pkg || !pkg.dsh?.bundle?.patch)continue;
  assert(pkg.name===name && pkg.version===release.version && pkg.integrity===scan.integrity,name);
  const go=pkg.dshGo||{}, contributions=go.contributes||{};
  if(go.minApp && !semver.gte('2.3.3',go.minApp))continue;
  const row={name,title:item.title.zh||item.title.en||name,desc:item.description.zh||item.description.en,
    spec:name+'@'+release.version,category:categories[metadata.category]||metadata.category,
    flags:info.risk.flags.filter(f=>f!=='not-adapted')};
  if(surfaces.some(k=>contributions[k]?.some(a=>!a.requires?.length &&
    (!a.effect || [a.effect].flat().some(e=>e?.type!=='open')))))row.shortcut=true;
  if(contributions.panels?.length)row.panel=true;
  if(!engines.dsh)row.unverified=true;
  if(tags.includes('android'))row.android=true;
  if(metadata.keywords?.length)row.keywords=metadata.keywords.slice(0,10).join(' ');
  if(item.title.en)row.en=item.title.en;
  if(item.description.en)row.enDesc=item.description.en;
  rows.push(row);
}
assert(rows.length>0);
rows.sort((a,b)=>Number(!!a.unverified)-Number(!!b.unverified) || Number(!!b.shortcut)-Number(!!a.shortcut) ||
  Number(!!b.android)-Number(!!a.android) || Number(!!a.panel)-Number(!!b.panel) ||
  a.flags.length-b.flags.length || (a.name<b.name?-1:1));
const data='[\n'+rows.map(x=>' '+JSON.stringify(x)).join(',\n')+'\n]\n';
assert(Buffer.byteLength(data)<1024*1024);
writeFileSync(new URL('../web/seed/work-market.json',import.meta.url),data);
console.log('DSH',dsh,'catalog',side.generatedAt,rows.length,'/',index.plugins.length,'eligible,',rows.filter(x=>x.unverified).length,'without a declared engine range');
