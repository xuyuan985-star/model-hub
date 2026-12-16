/* Standalone turn, payment and deck regression checks. Run with node tools/test-duel.cjs. */
const assert = require('node:assert/strict');
require('../web/js/duel-data.js');
require('../web/js/duel.js');
const pool=['OpenAI','Anthropic','Google','DeepSeek','Qwen','xAI','Meta']
  .map(creator=>({key:creator,name:creator,creator}));
const end={type:'end'}, skill={type:'act',t:'skill'};
function game(){
  const s=Duel.newGame({pool,seed:21,team0:pool.slice(0,3),team1:pool.slice(3,6),first:0});
  s.phase='action';
  return s;
}

for (const preset of DuelData.PRESETS) {
  const deck=preset.keys.concat(preset.keys);
  const {sides:[p]}=Duel.newGame({pool,deck0:deck,seed:17});
  assert.equal(p.hand.length,5);
  assert.equal(p.dice.length,8);
  assert.deepEqual([...p.hand,...p.deck].sort(),deck.slice().sort());
  assert.equal(new Set(deck).size,15);
  assert.equal(deck.length,30);
}
assert.deepEqual(Object.keys(DuelData.TITLES).sort(),DuelData.CARD_KEYS.slice().sort());

{
  const s=game(),[p,o]=s.sides;
  p.hand=['sk-websearch','mcp-memory','sk-shell'];
  p.dice=['pyro','hydro','geo','geo','geo','geo','geo','geo'];
  p.locks=[0];
  assert.equal(Duel.step(s,skill,null),'wait');
  assert.equal(p.dice.length,8);
  Duel.step(s,{type:'card',key:'sk-websearch'},null);
  assert.equal(p.dice[0],'pyro');
  assert.equal(s.turn,0);
  assert.equal(Duel.step(s,{type:'tune',key:'sk-shell',die:0},null),'wait');
  Duel.step(s,{type:'tune',key:'sk-shell',die:1},null);
  assert.equal(p.dice[1],'pyro');
  assert.equal(s.turn,0);
  o.chars[0].aura='hydro';
  Duel.step(s,skill,null);
  assert.equal(s.turn,1);
  assert.equal(o.chars[0].hp,6);
  assert.equal(p.echo.uses,2);
  assert.equal(Duel.step(s,end,null),'wait');
  Duel.step(s,null,end);
  assert.equal(s.nextFirst,1);
  Duel.step(s,{type:'switch',to:1},null);
  assert.equal(s.turn,0);
  assert.equal(p.active,1);
  Duel.step(s,end,null);
  assert.equal(s.phase,'reroll');
  assert.equal(s.first,1);
  assert.equal(o.chars[0].hp,5);
  assert.equal(p.echo.uses,1);
  s.phase='action';
  Duel.step(s,null,end);
  Duel.step(s,end,null);
  assert.equal(o.chars[0].hp,4);
  assert.equal(p.echo,null);
}
{
  const s=game(),[p,o]=s.sides;
  p.chars[0].hp=1;
  o.dice=Array(8).fill('omni');
  Duel.step(s,end,null);
  assert.equal(Duel.step(s,null,skill),'pending');
  assert.ok(s.pending[0].death);
  assert.deepEqual(Duel.legal(s,p),[{type:'switch',to:1},{type:'switch',to:2}]);
  assert.equal(Duel.step(s,null,skill),'pending');
  assert.equal(o.dice.length,4);
}
{
  const s=game(),p=s.sides[0];
  p.dice=Array(8).fill('omni');
  p.hand=['mcp-memory','mcp-sqlite','mcp-slack'];
  const play=key=>Duel.step(s,{type:'card',key},null);
  play('mcp-memory');
  assert.equal(p.discard.length,0);
  play('mcp-sqlite');
  play('mcp-slack');
  assert.deepEqual(p.discard,['mcp-memory']);
  assert.equal(p.supports[0].key,'mcp-slack');
  assert.equal(p.chars[0].equip.key,'mcp-sqlite');
}
// Every illustrated role has a stable portrait and once-per-round skill.
assert.equal(new Set(DuelData.CAST.map(m=>m.key)).size,15);
const portraitDir=require('node:path').join(__dirname,'../web/assets/fish/roles');
assert.equal(new Set(DuelData.CAST.map(m=>m.portrait)).size,15);
for(const m of DuelData.CAST){
  assert.match(m.portrait,/^[a-z]+$/);
  if(require('node:fs').existsSync(portraitDir))
    assert.ok(require('node:fs').existsSync(require('node:path').join(portraitDir,m.portrait+'.jpg')));
  assert.ok(DuelData.TALENTS[m.talent]);
  const s=Duel.newGame({pool,seed:4,team0:[m,pool[1],pool[2]],first:0});
  const [p,o]=s.sides;
  o.ended=true;s.phase='action';p.dice=Array(8).fill('omni');
  Duel.step(s,skill,null);
  const before=[p.hand.length,p.chars[0].shield,p.mods.freeSwitch,o.tax,o.chars[1].hp];
  assert.equal(p.chars[0].usedRound,1);
  Duel.step(s,skill,null);
  assert.deepEqual([p.hand.length,p.chars[0].shield,p.mods.freeSwitch,o.tax,o.chars[1].hp],before);
  assert.equal(p.chars[0].energy,m.talent==='charge'?3:2);
}
{
  const old=DuelData.PRESETS[1].keys.slice(0,10);
  const [p]=Duel.newGame({pool,seed:4,deck0:old.concat(old)}).sides;
  assert.deepEqual(p.hand.concat(p.deck).sort(),DuelData.PRESETS[1].keys.flatMap(k=>[k,k]).sort());
}
{
  const s=game(),[p,o]=s.sides;
  p.hand=['sk-codeinterp','sk-tts'];
  p.dice=Array(6).fill('omni');
  o.chars[0].hp=4;
  const before=JSON.stringify(s.sides);
  assert.equal(Duel.aiAction(s,p).key,'sk-codeinterp');
  assert.equal(JSON.stringify(s.sides),before);
  o.chars[0].hp=2;
  assert.deepEqual(Duel.aiAction(s,p),skill);
}
{
  const s=game(),[p,o]=s.sides;
  p.dice=Array(8).fill('omni');
  p.active=1;
  o.chars[0].aura='electro';
  o.chars[1].shield=2;
  Duel.step(s,skill,null);
  assert.deepEqual(o.chars.map(c=>c.hp),[7,9,9]);
  assert.equal(o.chars[1].shield,2);
}
{
  const s=game(),[p,o]=s.sides;
  p.dice=o.dice=Array(8).fill('omni');
  o.dice=o.dice.slice();
  p.active=1;
  o.chars[0].aura='hydro';
  Duel.step(s,skill,null);
  assert.equal(o.chars[0].frozen,1);
  o.hand=['sk-filesystem'];
  Duel.step(s,null,{type:'card',key:'sk-filesystem'});
  assert.equal(Duel.legal(s,o).some(a=>a.type==='act'),false);
  Duel.step(s,null,end);
  Duel.step(s,{type:'act',t:'atk'},null);
  assert.equal(o.chars[0].frozen,0);
  assert.equal(o.chars[0].hp,4);
}
{
  const s=game(),[p,o]=s.sides;
  p.dice=Array(8).fill('omni');o.ended=true;p.active=2;
  o.chars[0].aura='pyro';o.chars[1].aura='hydro';
  Duel.step(s,skill,null);
  assert.deepEqual(o.chars.map(c=>c.hp),[7,7,9]);
  assert.equal(o.chars[2].aura,'pyro');
  assert.equal(s.reactions,2);
}
for (const [aura,field,uses] of [['hydro','seed',1],['electro','quicken',2]]){
  const s=game(),[p,o]=s.sides;
  p.chars[1]=Duel.newGame({pool,team0:pool.slice(4,7)}).sides[0].chars[0];
  p.active=1;o.ended=true;p.dice=Array(9).fill('omni');
  o.chars[0].aura=aura;
  Duel.step(s,skill,null);
  assert.equal(p[field],uses);
  if(field==='seed')Duel.step(s,{type:'switch',to:0},null);
  Duel.step(s,skill,null);
  assert.equal(p[field],uses-1);
  assert.equal(o.chars[0].hp,field==='seed'?3:4);
}
const stats=Duel.sim(1000,{pool});
assert.equal(stats.capped,0);
assert.equal(stats.games,stats.sideWins[0]+stats.sideWins[1]+stats.draws);
console.log('Turn, tuning, support, reaction and replacement checks passed.',stats);
