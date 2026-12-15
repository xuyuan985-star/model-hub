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
  assert.equal(new Set(deck).size,10);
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
const stats=Duel.sim(1000,{pool});
assert.equal(stats.capped,0);
assert.equal(stats.games,stats.sideWins[0]+stats.sideWins[1]+stats.draws);
console.log('Turn, tuning, support, reaction and replacement checks passed.',stats);
