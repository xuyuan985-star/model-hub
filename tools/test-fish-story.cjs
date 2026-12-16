// Exercise complete routes from seeds using accepted actions only. No device saves.
'use strict';
const assert=require('node:assert/strict');
global.window=global;
for (const file of ['content','story','engine']) require('../web/js/fish-'+file+'.js');
const F=FishRules,C=FishContent;
for(const [id] of C.roles){
  for(const table of ['door','answer','talk','clue'])assert.ok(C[table][id],table+id);
  for(const step of ['press','allow','deny'])assert.ok(C.reactions[id][step].line);
}
for(const k of ['day','night','phone','radio'])assert.equal(Object.keys(C[k]).length,k==='day'||k==='phone'?14:13);
for(const line of Object.values(C.result))assert.ok(!/^[+/]/.test(line)&&line.length>50);
function run(seed,path){
  const rec={v:3,seed,moves:[]},s=F.replay(rec);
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
    if(d<=10)play('tv');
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
