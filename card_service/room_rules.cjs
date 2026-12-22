// Server-owned history. The standalone account bundle has a flat file layout.
'use strict';
const flat = require('fs').existsSync(require('path').join(__dirname, 'brawl.json'));
const js = flat ? './' : '../web/js/';
const data = require(flat ? './brawl.json' : '../web/seed/brawl.json');
const {BrawlEngine} = require(js+'brawl-engine.js');
require(js+'duel-data.js');
require(js+'duel.js');
const {game, seed, moves, lineups} = JSON.parse(require('fs').readFileSync(0, 'utf8'));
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
// Both the server bundle and the app use the same Duel rules. Store only indices
// and validated reroll selections. The client never supplies a roll, HP or result.
function rankedDuel(lineups) {
  const D = DuelData;
  const roster = seat => lineups[seat].slice(0,3).map(i=>D.CAST[i]);
  const deck = seat => {
    const keys=D.PRESETS[lineups[seat][3]].keys;
    return keys.concat(keys);
  };
  const s=Duel.newGame({pool:D.CAST,seed,team0:roster(0),team1:roster(1),
    name0:'房主',name1:'客方',deck0:deck(0),deck1:deck(1),first:seed&1,mode0:false,mode1:false});
  const recent=[];
  let kept=[false,false];
  function options() {
    const replacing=s.pending.findIndex(Boolean);
    if(replacing!==-1){
      return [replacing,Duel.legal(s,s.sides[replacing])];
    }
    if(s.phase==='reroll'){
      const turn=kept[s.first]?1-s.first:s.first;
      const a=[{type:'keep'}];
      if(s.sides[turn].rerolls>0)a.push({type:'reroll'});
      return [turn,a];
    }
    const p=s.sides[s.turn],foe=s.sides[1-s.turn],list=[];
    for(const a of Duel.legal(s,p)){
      if(a.type==='card' && D.CARDS[a.key].fx==='snipe'){
        foe.chars.forEach((ch,to)=>{if(!ch.dead)list.push({...a,to});});
      }else list.push(a);
    }
    for(let die=0;die<p.dice.length;die++){
      list.push({type:'lock',die});
      if(Duel.canTune(p,die))for(const key of new Set(p.hand))list.push({type:'tune',key,die});
    }
    if(p.rerollAll&&p.dice.length)list.push({type:'all'});
    return [s.turn,list];
  }
  function team(p){
    return {
      active:p.active, dice:p.dice.length, hand:p.hand.length, deck:p.deck.length, discard:p.discard.length,
      ended:p.ended,switchedFree:p.switchedFree,tax:p.tax,mods:p.mods,supports:p.supports.map(({key,hp})=>({key,hp})),
      echo:p.echo,bloom:!!p.seed,quicken:p.quicken||0,
      units:p.chars.map(ch=>({...unit(ch),hero:D.CAST.findIndex(m=>m.key===ch.key),
        aura:ch.aura||'',burn:ch.burn||0,frozen:ch.frozen||0,used:ch.usedRound||0,equip:ch.equip?ch.equip.key:''}))
    };
  }
  function board(){
    // private[] is removed before serializing any HTTP response. No deck order
    // or RNG state leaves the solver.
    return {round:s.round,first:s.first,nextFirst:s.nextFirst??-1,stage:s.phase,
      pending:s.pending.map(a=>a?(a.death?2:1):0),teams:s.sides.map(team),
      private:s.sides.map(p=>({hand:p.hand,dice:p.dice,locks:p.locks,rerolls:p.rerolls,all:p.rerollAll})),
      recent:recent.slice(-3),fx:s.fx.slice(-20)};
  }
  for(let n=0;n<=moves.length;n++){
    if(s.over)return {...board(),winner:s.winner};
    const [turn,choices]=options();
    if(n===moves.length)return {...board(),turn,choices};
    const history=moves[n], [i,mask]=Array.isArray(history)?history:[history,0];
    const a=choices[i],p=s.sides[turn];
    if(!a || (mask&&a.type!=='reroll'))return {error:'illegal_move'};
    s.fx.length=0;
    let message='';
    if(a.type==='reroll'){
      if(!Number.isSafeInteger(mask)||mask<=0||mask>=2**p.dice.length)return {error:'illegal_move'};
      const dice=p.dice.map((_,i)=>i).filter(i=>mask&(1<<i));
      if(!Duel.reroll(s,p,dice))return {error:'illegal_move'};
      message='重掷 '+dice.length+' 颗骰子';
    }else if(a.type==='keep'){
      kept[turn]=true;
      if(kept[0]&&kept[1])s.phase='action';
      message='确认骰子';
    }else if(a.type==='lock'){
      if(p.locks.includes(a.die))p.locks=p.locks.filter(i=>i!==a.die);
      else p.locks.push(a.die);
    }else if(a.type==='all'){
      --p.rerollAll;
      Duel.rollDice(s,p,p.dice.length);
      message='重掷全部骰子';
    }else if(s.pending[turn]){
      if(!Duel.replace(s,turn,a.to))return {error:'illegal_move'};
      message='派出 '+p.chars[a.to].name;
    }else{
      const before=s.round;
      message=a.type==='tune'?'调和元素骰':duelChoice(s,a).label;
      if(Duel.step(s,turn?null:a,turn?a:null)==='wait')return {error:'illegal_move'};
      if(s.round!==before)kept=[false,false];
    }
    if(message)recent.push(seat(turn)+' · '+message);
  }
}

function solve() {
  if(game==='duel'&&lineups)return rankedDuel(lineups);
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
