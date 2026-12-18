/* node tools/test-brawl.cjs */
const assert = require('node:assert/strict');
const data = require('../web/seed/brawl.json');
const engine = require('../web/js/brawl-engine.js').BrawlEngine;
const team = [{x:0,y:0,team:1,hp:10},{x:1,y:1,team:1,hp:10},{x:6,y:0,team:2,hp:10},
  {x:2,y:3,team:3,hp:10},{x:0,y:1,team:2,hp:0}];
assert.equal(engine.nearest(team,team[0]),team[3]);
team[3].hp=0;
assert.equal(engine.nearest(team,team[0]),team[2]);
function run(mode,seed,picks){
  const battle=engine.create(data,mode,seed,picks);
  while (!battle.result) {
    battle.step();
    for(const a of battle.all){
      assert(a.hp>=0 && a.hp<=a.max && Number.isFinite(a.damage));
      assert(a.x>=31 && a.x<=329 && a.y>=31 && a.y<=329);
      assert(Math.abs(a.x-180)+Math.abs(a.y-180)<=204.000001);
    }
    assert(battle.frame<=data.limit / engine.dt + 1);
  }
  const living=new Set(battle.all.filter(a=>a.hp>0).map(a=>a.team));
  if(battle.result.team) assert.deepEqual(living,new Set([battle.result.team]));
  assert(battle.all.some(a=>a.casts>0));
  return battle;
}
for(let mode=0;mode<data.modes.length;mode++){
  let total=0,draws=0;
  for(let seed=1;seed<=100;seed++){
    // Mix the high bits so every character can occupy the first slot.
    const match=run(mode,Math.imul(seed,2654435761)>>>0);
    assert.equal(!!match.rush,match.time>=engine.rushAt);
    if(!match.result.team) draws++;
    total+=match.time;
    const replay=run(mode,match.seed,match.all.map(a=>a.pick));
    assert.deepEqual(replay.log,match.log);
    assert.deepEqual(replay.all,match.all);
  }
  console.log(data.modes[mode].name, '100 场及回放通过，均时', (total/100).toFixed(1), '秒，平局',draws);
}
const guest=data.fighters.push(data.naiwa)-1;
for(const [mode,format] of data.modes.entries()){
  for(let seed=1;seed<=20;seed++){
    const picks=format.teams.map((_,i)=>i===(format.boss||0)?guest:i);
    const first=run(mode,seed,picks), replay=run(mode,seed,picks);
    const frog=first.all.find(a=>a.spec===data.naiwa);
    assert(frog.casts>0 && frog.damage>0);
    assert.deepEqual(first.log,replay.log);
    assert.deepEqual(first.all,replay.all);
  }
}
console.log('PASS Naiwa, 4 modes including boss, 80 matches and replays');
