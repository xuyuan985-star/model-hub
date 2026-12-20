// Server-owned history. The standalone account bundle has a flat file layout.
'use strict';
const flat = require('fs').existsSync(require('path').join(__dirname, 'brawl.json'));
const js = flat ? './' : '../web/js/';
const data = require(flat ? './brawl.json' : '../web/seed/brawl.json');
const {BrawlEngine} = require(js+'brawl-engine.js');
require(js+'duel-data.js');
require(js+'duel.js');
const {game, seed, moves} = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const send = x => process.stdout.write(JSON.stringify(x));
const seat = i => i ? '客方' : '房主';
function unit(c) {
  return {name:c.name, hp:c.hp, max:c.maxHp || c.max, energy:c.energy || 0, shield:c.shield};
}
function duelChoice(s, a) {
  const side = s.sides[s.turn];
  const cost = Duel.costOf(s, side, a).total;
  let text;
  if (a.type === 'end') text = '结束回合';
  if (a.type === 'switch') text = '换上 ' + side.chars[a.to].name;
  if (a.type === 'card') text = DuelData.TITLES[a.key] || a.key;
  if (a.type === 'act') {
    const skill = side.chars[side.active].skills.find(k=>k.t===a.t);
    text = ({atk:'普攻',skill:'战技',burst:'爆发'})[a.t] + ' · ' + skill.name;
  }
  return {...a, label:text + (cost?' · '+cost+'骰':'')};
}
function solve() {
  if (game === 'brawl') {
    if (moves.some(i => !data.fighters[i])) return {error:'illegal_move'};
    if (moves.length < 2) return {turn:moves.length, choices:data.fighters.map(f=>f.name)};
    const m = BrawlEngine.create(data, 1, seed, moves), samples = [];
    // Positions and remaining HP from the real 30 Hz engine, sampled at 5 Hz.
    const sample = () => samples.push(m.all.flatMap(a=>[Math.round(a.x),Math.round(a.y),a.hp]));
    sample();
    while (!m.result && m.frame < 10000) {
      m.step();
      if (m.result || m.frame%6===0) sample();
    }
    if (!m.result) return {error:'incomplete'};
    return {winner:m.result.team-1, picks:moves, seed, frames:m.frame, samples,
      teams:m.all.map(a=>({active:0,units:[unit(a)]})),
      recent:m.all.map(a=>seat(a.i)+' · '+a.name+' 造成 '+a.damage+' 点伤害')};
  }
  const pool = ['OpenAI','Anthropic','Google','DeepSeek','Qwen','xAI','Meta']
    .map(creator=>({creator,key:creator,name:creator}));
  // Use automatic replacement on KO. Neither side is allowed to send a client state.
  const s = Duel.newGame({pool,seed,mode0:'relay',mode1:'relay',first:0}), recent=[];
  const board = () => ({round:s.round,recent:recent.slice(-3),
    teams:s.sides.map(p=>({active:p.active,dice:p.dice.length-p.locks.length,units:p.chars.map(unit)}))});
  for(let n=0; n<=moves.length; n++){
    if(s.over) return {...board(),winner:s.winner};
    if(s.phase==='reroll'){
      s.sides.forEach(p=>Duel.autoReroll(s,p));
      s.phase='action';
    }
    const acts = Duel.legal(s,s.sides[s.turn]);
    if(n===moves.length) return {...board(),turn:s.turn,choices:acts.map(a=>duelChoice(s,a))};
    const act = acts[moves[n]];
    if (act) recent.push(seat(s.turn)+' · '+duelChoice(s,act).label);
    if(!act || Duel.step(s,s.turn===0?act:null,s.turn===1?act:null)==='wait') return {error:'illegal_move'};
  }
}
send(solve());
