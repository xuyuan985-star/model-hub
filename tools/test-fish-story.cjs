// Exercise complete routes from seeds using accepted actions only. No device saves.
'use strict';
const assert=require('node:assert/strict');
global.window=global;
for (const file of ['content','story','engine']) require('../web/js/fish-'+file+'.js');
const F=FishRules,C=FishContent;
{
  const replay=moves=>F.replay({v:5,seed:80,moves});
  const visit=['nw:reply','sleep','nw:ask'];
  const ask=replay(visit);
  assert(!F.apply(ask,'nw:ask') && !F.apply(ask,'nw:tap'));
  const regular=['allow:0','allow:1','allow:2','wake','tv'];
  const baseline=replay(['sleep',...regular]);
  for(const action of ['nw:keep','nw:leave']){
    const guest=replay([...visit,action,...regular]);
    assert.equal(F.apply(guest,'nw:tap'),action==='nw:keep');
    assert(!F.apply(guest,'nw:tap') && !F.apply(guest,'nw:reply'));
    for(const k of Object.keys(baseline))if(k!=='log')assert.deepEqual(guest[k],baseline[k],k);
  }
  console.log('PASS extra visitor, both decisions and unchanged simulation');
}
for(const [id] of C.roles){
  for(const table of ['door','answer','talk','clue'])assert.ok(C[table][id],table+id);
  for(const step of ['press','allow','deny'])assert.ok(C.reactions[id][step].line);
}
for(const k of ['day','night','phone','radio'])assert.equal(Object.keys(C[k]).length,k==='day'||k==='phone'?14:13);
for(const line of Object.values(C.result))assert.ok(!/^[+/]/.test(line)&&line.length>50);
{
  const moves=['sleep','allow','allow','allow','wake','tv'];
  const s=F.replay({v:4,seed:80,moves});
  assert.ok(!F.known(s,0)&&F.known(s,1)&&!F.known(s,2));
  assert.ok(!F.apply(s,'tv:3')&&!F.apply(s,'inspect:0:0'));
  assert.ok(F.apply(s,'tv:1')&&F.apply(s,'inspect:0:0')&&!F.apply(s,'tv:1'));
  const old=moves.concat('inspect:0:8');
  const migrated=F.replay({v:4,seed:80,moves:old,tvLegacy:old.length});
  assert.deepEqual(migrated,F.replay({v:3,seed:80,moves:old}));
  assert.ok((migrated.queue[0].checked&256)&&!F.apply(migrated,'inspect:1:8'));
  assert.throws(()=>F.replay({v:4,seed:80,moves:old}));
  console.log('PASS TV gates, missed episodes, archived clues and legacy saves');
}
{
  assert.deepEqual(F.rooms,['客厅','卧室','厨房','储藏间','浴室']);
  const moves=['tv','sleep','allow:3','allow:4','allow:5','wake','inspect:0:0','rooms:345'];
  const old=F.replay({v:4,seed:80,moves});
  const places=s=>F.residents(s).map(g=>F.rooms[g.room]);
  assert.deepEqual(places(old),['客厅','储藏间','浴室']);
  assert.equal(old.energy,2);
  assert.ok(old.queue[0].checked);
  assert.ok(!F.apply(old,'rooms:555'));
  const updated={v:5,seed:80,roomLegacy:moves.length,moves:moves.concat('rooms:332')};
  assert.ok(F.apply(old,'rooms:332'));
  assert.deepEqual(F.replay(updated),old);
  assert.throws(()=>F.replay({...updated,roomLegacy:99}));
  assert.throws(()=>F.replay({v:5,seed:0,moves:['sleep','allow:5']}));
  for(let seed=0;seed<256;seed++){
    const load=(v,moves)=>F.replay({v,seed,moves});
    const identity=s=>s.queue.map(g=>[g.id,g.fake,g.flags]);
    const guests=load(4,['sleep','allow:3','allow:3','allow:3','wake']);
    assert.equal(new Set(places(guests)).size,3);
    assert.deepEqual(identity(guests),identity(load(5,[])));
    assert.deepEqual(load(5,[]).queue.reduce((counts,g)=>{counts[g.room]++;return counts;},[0,0,0,0,0]),[3,3,3,3,3]);
  }
  console.log('PASS five rooms, 256 legacy corridor migrations, evidence, assignments and RNG');
}
function run(seed,path){
  const rec={v:5,seed,moves:[]},s=F.replay(rec);
  function play(cmd){
    assert.ok(F.apply(s,cmd),[path,seed,s.day,cmd].join('/'));
    rec.moves.push(cmd);
  }
  function take(id){
    if(!FishStory.choices(s).some(a=>a.id===id))return false;
    play('plot:'+id);
    assert.ok(!F.apply(s,'plot:'+id));
    return true;
  }
  let saved=false,free=false;
  while(!s.result){
    const d=s.day;
    if(d<=10){
      assert.equal(F.known(s,d-1),false);
      if(F.residents(s).length){
        const i=s.queue.indexOf(F.residents(s)[0]),before=JSON.stringify(s);
        assert.equal(F.apply(s,'inspect:'+i+':'+(d-1)),false);
        assert.equal(JSON.stringify(s),before);
      }
      play('tv');
      for(let j=0;j<10;j++)assert.equal(F.known(s,j),j<d);
    }
    if(path==='signal'&&[1,4,7,8,11].includes(d)){
      play('plot:radio');
      assert.equal(F.apply(s,'plot:radio'),false);
    }
    if(path==='reunion')take('letter');
    if(path==='rescue'&&d===12){
      take('boat');
      let n=F.residents(s).length;
      if(take('hide')){saved=true;assert.equal(F.residents(s).length,n);}
    }
    const query={signal:['verify',8,11,['perplexity','minimax']],
      reunion:['date',6,9,['glm','wenxin']],rescue:['suspect',3,11,['llama','mistral']]}[path];
    if(query && d>=query[1] && d<=query[2]){
      const g=F.residents(s).find(g=>query[3].includes(C.roles[g.id][0]));
      if(g){if(!g.talked)play('talk:'+s.queue.indexOf(g));take(query[0]);}
    }
    if(path==='signal'&&d===11&&s.plot.signal){
      const energy=s.energy;
      play('inspect:'+s.queue.indexOf(F.residents(s)[0])+':7');
      assert.equal(s.energy,energy);free=true;
    }
    if(d===9){
      if(path==='reunion')take('keep');
      if(path==='seized'||path==='sanity')take('hand');
    }
    if(d===14&&['mistakes','sanity'].includes(path))for(const g of F.residents(s).slice(0,4))play('remove:'+s.queue.indexOf(g));
    play('sleep');
    while(s.phase==='night'){
      if(path==='tide'&&s.plot.tide===0)take('listen');
      if(path==='passers'){take('cat');take('trade');}
      const g=s.queue[s.next];
      let accept=!g.fake;
      if(path==='alone')accept=false;
      if(path==='overrun')accept=g.fake;
      if((path==='remaining'||path==='tide')&&d>=8&&d<13&&g.fake&&!F.population(s).fake)accept=true;
      play(accept?'allow:'+g.room:'deny');
    }
    if(s.phase==='dawn')play('wake');
    assert.deepEqual(F.replay(rec),s);
  }
  if(path==='rescue')return saved;
  if(path==='passers')return s.plot.cat&&s.plot.traded;
  if(path==='signal'&&!free)return false;
  return s.result===path;
}
for(const route of [...Object.keys(C.result),'rescue','passers']){
  let seed=0;
  while(seed<256&&!run(seed,route))seed++;
  assert.ok(seed<256,route+' unreachable');
  console.log('PASS',route,seed);
}
