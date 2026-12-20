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
function solve() {
  if (game === 'brawl') {
    if (moves.some(i => !data.fighters[i])) return {error:'illegal_move'};
    if (moves.length < 2) return {turn:moves.length, choices:data.fighters.map(f=>f.name)};
    const m = BrawlEngine.create(data, 1, seed, moves);
    while (!m.result && m.frame < 10000) m.step();
    return {winner:m.result.team-1, picks:moves, seed, frames:m.frame};
  }
  const pool = ['OpenAI','Anthropic','Google','DeepSeek','Qwen','xAI','Meta']
    .map(creator=>({creator,key:creator,name:creator}));
  // Use automatic replacement on KO. Neither side is allowed to send a client state.
  const s = Duel.newGame({pool,seed,mode0:'relay',mode1:'relay',first:0});
  for(let n=0; n<=moves.length; n++){
    if(s.over) return {winner:s.winner,round:s.round};
    if(s.phase==='reroll'){
      s.sides.forEach(p=>Duel.autoReroll(s,p));
      s.phase='action';
    }
    const acts = Duel.legal(s,s.sides[s.turn]);
    if(n===moves.length) return {round:s.round,turn:s.turn,choices:acts,
      teams:s.sides.map(p=>({active:p.active,units:p.chars.map(c=>({hp:c.hp,name:c.name}))}))};
    const act = acts[moves[n]];
    if(!act || Duel.step(s,s.turn===0?act:null,s.turn===1?act:null)==='wait') return {error:'illegal_move'};
  }
}
send(solve());
