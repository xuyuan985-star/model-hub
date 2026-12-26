/* 模型对决。人机与自对战共用同一个逐行动状态机，回合和随机数可续存。 */
(function (w) {
  'use strict';
  var D = w.DuelData, B = D.BUDGET, EL = D.EL;
  var doc = w.document;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ============================ 随机数 ============================ */
  function mkRng(seed) {
    var s = (seed >>> 0) || 1;
    var f = function () {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // P2-17：闭包里的 s 平时取不到，存档得靠它把随机数状态一起带走（恢复后骰子 / AI 决策才能接上）。
    // s 可能是 int32 负数，restoreGame 里按 >>> 0 还原，位模式一致。
    f.state = function () { return s; };
    return f;
  }
  function pick(arr, rng) { return arr[Math.floor(rng() * arr.length) % arr.length]; }
  function shuffle(a, rng) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1)), t = a[i];
      a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ============================ 卡牌 / 角色 ============================ */
  function nameOf(key){return D.TITLES[key]||sourceOf(key);}
  function sourceOf(key) {
    var G = w.GAME_SKILL;
    return (G && G.byKey && G.byKey[key] && G.byKey[key].name) || key;
  }
  function ruleOf(key) {
    if(key==='mcp-memory')return '装备后，每次使用技能额外获得 1 能量。';
    if(key==='mcp-gdrive')return '回合开始时，自动弃掉第一张手牌并补一张。';
    var G = w.GAME_SKILL;
    return (G && G.byKey && G.byKey[key] && G.byKey[key].rule) || '';
  }
  function pool() {
    var G = w.Game;
    if (!G || !G.catalog) return D.CAST.slice();
    var c = G.catalog() || {};
    var all = c.all || (c.list || []).concat(c.mediaList || [], c.unratedList || [], c.legacyList || []);
    return D.CAST.concat(all.filter(function (m) { return m && m.key && m.name && m.creator; }));
  }

  function buildChar(m) {
    return {
      key: m.key, name: m.name, creator: m.creator, rarity: m.rarity || 'R',
      el: D.elOf(m), hp: B.HP, maxHp: B.HP, energy: 0, shield: 0, aura: null,
      equip: null, dead: false, frozen: 0, burn: 0,
      talent: m.talent || '', skills: D.skillsOf(m)
    };
  }
  /* 队伍元素互不相同（骰面才有意义），凑不齐时允许重复 */
  function pickTeam(P, rng, given) {
    if (given && given.length === 3) return given.map(buildChar);
    var out = [], used = {}, guard = 0;
    while (out.length < 3 && guard++ < 500) {
      var m = pick(P, rng), el = D.elOf(m);
      if (used[el]) continue;
      used[el] = 1; out.push(buildChar(m));
    }
    while (out.length < 3) out.push(buildChar(pick(P, rng)));
    return out;
  }
  function mkDeck(rng, n) {
    var keys = shuffle(D.CARD_KEYS.slice(), rng), out = [];
    while (out.length < n) {
      for (var i = 0; i < keys.length && out.length < n; i++) out.push(keys[i]);
      shuffle(keys, rng);
    }
    return shuffle(out, rng);
  }

  function preset(i) {
    var keys=D.PRESETS[i].keys;
    return keys.concat(keys);
  }
  function validDeck(deck) {
    var copies={};
    return Array.isArray(deck) && deck.length===B.DECK && deck.every(function(k){
      copies[k]=(copies[k]||0)+1;
      return D.CARD_KEYS.indexOf(k)!==-1 && copies[k]<=2;
    });
  }
  // 补齐旧的 20 张牌组。对局中的牌堆由快照直接恢复，不参与扩充。
  function expandDeck(cards){
    if(!Array.isArray(cards)||cards.length!==20)return cards;
    var out=cards.slice();
    var match=D.PRESETS.find(function(p){
      return p.keys.slice(0,10).every(function(k){return out.filter(function(v){return k===v;}).length===2;});
    });
    (match?match.keys:D.CARD_KEYS).forEach(function(k){
      if(out.length<B.DECK&&out.indexOf(k)<0)out.push(k,k);
    });
    return out;
  }
  function makeDeck(deck,rng) {
    deck=expandDeck(deck);
    return validDeck(deck)?shuffle(deck.slice(),rng):mkDeck(rng,B.DECK);
  }
  function mkSide(idx, team, deck, mode, name) {
    return {
      idx: idx, name: name, mode: mode || null, isAI: !!mode,
      chars: team, active: 0,
      dice: [], rerolls: B.REROLLS, rerollAll: 0,
      hand: [], deck: deck.slice(), discard: [],
      supports: [], echo:null, locks:[],
      spent: 0, ended: false, tax: 0, switchedFree: false,
      mods: { atkBonus: 0, discount: 0, freeSwitch: 0 }
    };
  }

  /* ============================ 状态 ============================ */
  function newGame(opts) {
    opts = opts || {};
    var P = opts.pool || pool();
    if (!P.length) P = [{ key: 'dummy-a', name: '占位模型 A', creator: 'OpenAI', rarity: 'R' },
                        { key: 'dummy-b', name: '占位模型 B', creator: 'Anthropic', rarity: 'R' },
                        { key: 'dummy-c', name: '占位模型 C', creator: 'Google', rarity: 'R' }];
    var rng = mkRng(opts.seed == null ? ((Date.now() & 0x7fffffff) || 1) : opts.seed);
    var S = {
      rng: rng, pool: P, round: 0,
      first: opts.first == null ? (rng() < 0.5 ? 0 : 1) : opts.first,
      turn:0, nextFirst:null, pending: [null, null],
      over: false, winner: -1, phase: 'reroll', log: [], fx: []
    };
    S.sides = [
      mkSide(0, pickTeam(P, rng, opts.team0), makeDeck(opts.deck0,rng), opts.mode0 == null ? null : opts.mode0, opts.name0 || '我方'),
      mkSide(1, pickTeam(P, rng, opts.team1), makeDeck(opts.deck1,rng), opts.mode1 == null ? 'relay' : opts.mode1, opts.name1 || '对手')
    ];
    draw(S, S.sides[0], B.START_HAND);
    draw(S, S.sides[1], B.START_HAND);
    if(opts.opening) S.phase='opening';
    else startRound(S);
    return S;
  }

  function begin(S,lead,swap) {
    if(S.phase!=='opening'||!S.sides[0].chars[lead])return;
    var p=S.sides[0],held=[];
    p.active=lead;
    // 暂存换下的牌，直到抽完替换牌，避免把同一张抽回来。
    p.hand=p.hand.filter(function(k,i){if(swap[i])held.push(k);return !swap[i];});
    draw(S,p,held.length);
    if(held.length)p.deck=shuffle(p.deck.concat(held),S.rng);
    log(S,'我方首发 '+p.chars[lead].name+'，替换 '+held.length+' 张起手牌');
    startRound(S);
  }

  function log(S, t) {
    S.log.push(t);
    if (S.log.length > 60) S.log.shift();
  }
  function pushFx(S, ev) {
    if (!S || !S.fx) return;
    S.fx.push(ev);
    if (S.fx.length > 24) S.fx.shift();
  }
  function alive(p) {
    var n = 0, i;
    for (i = 0; i < p.chars.length; i++) if (!p.chars[i].dead) n++;
    return n;
  }
  function hasBench(p) {
    for (var i = 0; i < p.chars.length; i++) if (i !== p.active && !p.chars[i].dead) return true;
    return false;
  }
  function totalHp(p) {
    var n = 0, i;
    for (i = 0; i < p.chars.length; i++) if (!p.chars[i].dead) n += p.chars[i].hp;
    return n;
  }
  function hasSup(p, fx) {
    for (var i = 0; i < p.supports.length; i++) if (p.supports[i].fx === fx) return true;
    return false;
  }

  /* ============================ 骰子 ============================ */
  function diceFaces(p) {
    var wt = {}, i, act = p.chars[p.active];
    for (i = 0; i < D.ELEMENTS.length; i++) wt[D.ELEMENTS[i]] = 1;
    wt[D.OMNI] = 2;
    for (i = 0; i < p.chars.length; i++) {
      var c = p.chars[i];
      if (!c.dead) wt[c.el] = (c.el === act.el) ? 4 : 3;
    }
    return wt;
  }
  function rollFace(wt, rng) {
    var keys = Object.keys(wt), sum = 0, i;
    for (i = 0; i < keys.length; i++) sum += wt[keys[i]];
    var r = rng() * sum;
    for (i = 0; i < keys.length; i++) { r -= wt[keys[i]]; if (r <= 0) return keys[i]; }
    return keys[keys.length - 1];
  }
  function rollDice(S, p, n) {
    var wt = diceFaces(p), d = [], i;
    for (i = 0; i < n; i++) d.push(rollFace(wt, S.rng));
    p.dice = d; p.locks=[];
  }
  function reroll(S, p, idxs) {
    if (p.rerolls > 0) p.rerolls--;
    else if (p.rerollAll > 0) p.rerollAll--;
    else return false;
    var wt = diceFaces(p), i;
    for (i = 0; i < idxs.length; i++) {
      if (idxs[i] >= 0 && idxs[i] < p.dice.length) p.dice[idxs[i]] = rollFace(wt, S.rng);
    }
    return true;
  }
  /* AI：留下当前角色元素 / 万能 / 已攒满能量角色的元素，其余全部重掷 */
  function rerollChoices(p) {
    var keep = {}, i, me = p.chars[p.active];
    keep[me.el] = 1; keep[D.OMNI] = 1;
    for (i = 0; i < p.chars.length; i++) {
      var c = p.chars[i];
      if (!c.dead && c.energy >= B.ENERGY_MAX) keep[c.el] = 1;
    }
    var idx = [];
    for (i = 0; i < p.dice.length; i++) if (!keep[p.dice[i]]) idx.push(i);
    return idx;
  }
  function autoReroll(S, p) {
    var idx = rerollChoices(p);
    while(idx.length && p.rerolls>0){reroll(S,p,idx);idx=rerollChoices(p);}
  }

  /* ============================ 行动消耗 ============================ */
  function costOf(S, p, a) {
    var me = p.chars[p.active], el = 0, any = 0, elKey = D.OMNI;
    if (!a || a.type === 'end') return { el: 0, any: 0, elKey: elKey, total: 0 };
    if (a.type === 'card') any = D.CARDS[a.key].cost;
    else if (a.type === 'switch') {
      any = 1;
      if (p.mods.freeSwitch > 0 || (hasSup(p, 'switchFree') && !p.switchedFree)) any = 0;
    } else {
      var sk = me.skills[a.t === 'atk' ? 0 : (a.t === 'skill' ? 1 : 2)];
      el = sk.cost.el; any = sk.cost.any; elKey = me.el;
      if (a.t === 'skill' && hasSup(p, 'skillDiscount')) any = Math.max(0, any - 1);
    }
    var total = Math.max(0, el + any + p.tax - p.mods.discount);
    if (total < el) el = total;
    any = total - el;
    return { el: el, any: any, elKey: elKey, total: total };
  }
  function canPay(p, c) {
    if (p.dice.length - p.locks.length < c.total) return false;
    if (!c.el) return true;
    var have = 0, i, d;
    for (i = 0; i < p.dice.length; i++) {
      if(p.locks.indexOf(i)!==-1)continue;
      d = p.dice[i];
      if (d === D.OMNI || d === c.elKey) have++;
    }
    return have >= c.el;
  }
  // 长按预览与实际支付使用同一个选骰顺序，包括锁定骰、减费和万能骰。
  function paymentIndices(p, c) {
    var spec = [], omni = [], rest = [], use = [], i, d;
    for (i = 0; i < p.dice.length; i++) {
      if(p.locks.indexOf(i)!==-1)continue;
      d = p.dice[i];
      if (d === D.OMNI) omni.push(i); else if (d === p.chars[p.active].el) spec.push(i); else rest.push(i);
    }
    var take = Math.min(c.el, spec.length);
    for (i = 0; i < take; i++) use.push(spec[i]);
    for (i = 0; i < c.el - take; i++) use.push(omni[i]);
    // 「任意」优先花杂色，其次多余的同色，最后才动万能
    var pool2 = rest.concat(spec.slice(take), omni.slice(c.el - take));
    for (i = 0; i < c.any && i < pool2.length; i++) use.push(pool2[i]);
    return use.sort(function (x, y) { return y - x; });
  }
  function pay(p,c) {
    var use=paymentIndices(p,c);
    for (var i = 0; i < use.length; i++) p.dice.splice(use[i], 1);
    p.locks=[];
    return use.length;
  }

  /* ============================ 伤害 / 治疗 / 死亡 ============================ */
  function pendingOf(S, i) { return S.pending[i] || null; }
  function damageAfterArmor(ch, dmg) {
    return ch.equip && ch.equip.fx === 'armor' && dmg > 1 ? dmg - 1 : dmg;
  }
  function dealDmg(S, side, ci, dmg, piercing) {
    var ch = side.chars[ci];
    if (!ch || ch.dead || dmg <= 0) return 0;
    if(!piercing)dmg = damageAfterArmor(ch, dmg);
    var ab = piercing?0:Math.min(ch.shield, dmg);
    ch.shield -= ab; dmg -= ab;
    var real = Math.min(ch.hp, dmg);
    ch.hp -= real;
    if (ch.hp <= 0) {
      if(ch.equip)side.discard.push(ch.equip.key);
      ch.dead = true; ch.hp = 0; ch.aura = null; ch.equip = null;
      ch.frozen = 0; ch.burn = 0; ch.energy = 0; ch.shield = 0;
      log(S, '　' + ch.name + ' 倒下了');
      if (!alive(side)) { S.over = true; S.winner = 1 - side.idx; log(S, side.name + ' 全员倒下，' + S.sides[1 - side.idx].name + ' 获胜'); }
      else if (side.active === ci) S.pending[side.idx] = { death: true };
    }
    return real;
  }
  function heal(S, p, n) {
    var ch = p.chars[p.active];
    if (ch.dead) return;
    var before = ch.hp;
    ch.hp = Math.min(ch.maxHp, ch.hp + n);
    if (ch.hp > before) {
      log(S, '　' + ch.name + ' 回复 ' + (ch.hp - before) + ' 点生命');
      pushFx(S, { kind: 'heal', fromSide: p.idx, fromIdx: p.active, toSide: p.idx, toIdx: p.active, val: ch.hp - before });
    }
  }
  function oppDiscard(S, o, n) {
    for (var i = 0; i < n && o.hand.length; i++) {
      var k = o.hand.shift();
      o.discard.push(k);
      log(S, '　' + o.name + ' 弃掉「' + nameOf(k) + '」');
    }
  }
  function bestTarget(o) {
    var best = -1, bh = 1e9, i;
    for (i = 0; i < o.chars.length; i++) {
      var c = o.chars[i];
      if (c.dead) continue;
      if (c.hp + c.shield < bh) { bh = c.hp + c.shield; best = i; }
    }
    return best;
  }
  function doSwitch(S, p, to, forced) {
    if (to == null || to < 0 || to >= p.chars.length || p.chars[to].dead) return false;
    p.active = to;
    log(S, p.name + (forced ? ' 被迫切换到 ' : ' 切换到 ') + p.chars[to].name);
    pushFx(S, { kind: 'switch', fromSide: p.idx, fromIdx: to, toSide: p.idx, toIdx: to, el: p.chars[to].el });
    return true;
  }

  /* ============================ 摸牌 / 支援 ============================ */
  function draw(S, p, n) {
    for (var i = 0; i < n; i++) {
      if (!p.deck.length) {
        if (!p.discard.length) return;
        p.deck = shuffle(p.discard, S.rng);
        p.discard = [];
      }
      var k = p.deck.pop();
      if (p.hand.length >= B.HAND_MAX) { p.discard.push(k); continue; }
      p.hand.push(k);
      if(S.phase==='action')pushFx(S,{kind:'draw',fromSide:p.idx,index:p.hand.length-1});
    }
  }
  function supFx(S, p, when) {
    for (var i = 0; i < p.supports.length; i++) {
      var s = p.supports[i];
      switch (s.fx) {
        case 'omniPerRound': if (when === 'start' && p.dice.length < 12) p.dice.push(D.OMNI); break;
        case 'omniAv': if (when === 'start') { if (p.dice.length < 12) p.dice.push(D.OMNI); p.rerolls++; } break;
        case 'omniOne':
          if (when === 'start') {
            var act = p.chars[p.active].el, j, done = false;
            for (j = 0; j < p.dice.length && !done; j++) {
              if (p.dice[j] !== D.OMNI && p.dice[j] !== act) { p.dice[j] = D.OMNI; done = true; }
            }
            if (!done) for (j = 0; j < p.dice.length && !done; j++) if (p.dice[j] !== D.OMNI) { p.dice[j] = D.OMNI; done = true; }
          }
          break;
        case 'extraReroll': if (when === 'start') p.rerolls++; break;
        case 'recycle':
          if (when === 'start' && p.hand.length) { p.discard.push(p.hand.shift()); draw(S, p, 1); }
          break;
        case 'drawLow': if (when === 'draw' && p.hand.length <= 3) draw(S, p, 1); break;
        case 'drawEnd': if (when === 'end') draw(S, p, 1); break;
      }
    }
  }

  /* ============================ 行动 ============================ */
  // 展示与结算共用当前目标、增伤及元素反应。仅结算时消耗增益。
  function forecast(S, p, a) {
    var o = S.sides[1 - p.idx], me = p.chars[p.active], tg = o.chars[o.active];
    var sk = me.skills[a.t === 'atk' ? 0 : (a.t === 'skill' ? 1 : 2)];
    var el = sk.el, dmg = sk.dmg + p.mods.atkBonus;
    if (a.t === 'atk' && me.equip && me.equip.fx === 'atkAttach') el = me.el;
    if (a.t === 'atk' && hasSup(p, 'atkUp')) dmg++;
    if (a.t === 'skill' && hasSup(p, 'skillPing')) dmg++;
    if (a.t === 'burst' && me.equip && me.equip.fx === 'burstUp') dmg += 2;
    var shatter=tg.frozen&&(el==='pyro'||el===D.PHYS);
    var quicken=p.quicken&&(el==='electro'||el==='dendro');
    var seed=p.seed&&(el==='pyro'||el==='electro');
    if(shatter)dmg+=2;
    if(seed)dmg+=2;
    if(quicken)dmg++;
    var rx = D.reactionOf(tg.aura, el);
    if (rx) dmg += rx.dmg + (hasSup(p, 'reactUp') ? 1 : 0);
    var net = Math.max(0, damageAfterArmor(tg, dmg) - tg.shield);
    return { shatter:shatter,seed:seed,quicken:quicken,sk: sk, aura: tg.aura, el: el, dmg: dmg, rx: rx, net: net, loss: Math.min(tg.hp, net) };
  }
  function secondaryHit(S,side,i,n,label,el,piercing){
    var loss=dealDmg(S,side,i,n,piercing);
    pushFx(S,{kind:'attack',toSide:side.idx,toIdx:i,el:el,dmg:loss,reaction:label});
  }
  function triggerTalent(S,p,me){
    if(!me.talent||me.usedRound===S.round)return;
    me.usedRound=S.round;
    var o=S.sides[1-p.idx];
    switch(me.talent){
      case 'draw':draw(S,p,1);break;
      case 'heal':heal(S,p,1);break;
      case 'guard':me.shield++;if(S.trial)pushFx(S,{kind:'shield',toSide:p.idx,toIdx:p.active,val:1});break;
      case 'charge':me.energy=Math.min(B.ENERGY_MAX,me.energy+1);break;
      case 'rotate':p.mods.freeSwitch++;break;
      case 'tax':o.tax++;break;
      case 'convert':
        var j=p.dice.findIndex(function(_,i){return canTune(p,i);});
        if(j<0)return;
        p.dice[j]=D.OMNI;break;
      case 'splash':
        var index=-1;
        o.chars.forEach(function(ch,i){
          if(i!==o.active&&!ch.dead&&(index<0||ch.hp<o.chars[index].hp))index=i;
        });
        if(index<0)return;
        secondaryHit(S,o,index,1,'追击',me.el,true);break;
      default:return;
    }
    log(S,me.name+' · '+D.TALENTS[me.talent]);
  }
  function attack(S, p, a) {
    var o = S.sides[1 - p.idx], me = p.chars[p.active], tg = o.chars[o.active];
    var f = forecast(S, p, a), sk = f.sk, el = f.el, dmg = f.dmg, rx = f.rx;
    if (p.idx === 0) {
      if (rx) S.reactions = (S.reactions || 0) + 1;
      if (a.t === 'burst') S.bursts = (S.bursts || 0) + 1;
    }
    if (a.t === 'burst') me.energy = 0;
    p.mods.atkBonus = 0;
    if(f.shatter)tg.frozen=0;
    if(f.seed)p.seed=0;
    if(f.quicken)p.quicken--;
    if (rx) tg.aura = null;
    else if (D.AURA_ELS.indexOf(el) >= 0) tg.aura = el;
    log(S, p.name + (forced ? ' 被迫切换到 ' : ' 切换到 ') + p.chars[to].name);
    pushFx(S, { kind: 'switch', fromSide: p.idx, fromIdx: to, toSide: p.idx, toIdx: to, el: p.chars[to].el });
    return true;
  }

  /* ============================ 摸牌 / 支援 ============================ */
  function draw(S, p, n) {
    for (var i = 0; i < n; i++) {
      if (!p.deck.length) {
        if (!p.discard.length) return;
        p.deck = shuffle(p.discard, S.rng);
        p.discard = [];
      }
      var k = p.deck.pop();
      if (p.hand.length >= B.HAND_MAX) { p.discard.push(k); continue; }
      p.hand.push(k);
      if(S.phase==='action')pushFx(S,{kind:'draw',fromSide:p.idx,index:p.hand.length-1});
    }
  }
  function supFx(S, p, when) {
    for (var i = 0; i < p.supports.length; i++) {
      var s = p.supports[i];
      switch (s.fx) {
        case 'omniPerRound': if (when === 'start' && p.dice.length < 12) p.dice.push(D.OMNI); break;
        case 'omniAv': if (when === 'start') { if (p.dice.length < 12) p.dice.push(D.OMNI); p.rerolls++; } break;
        case 'omniOne':
          if (when === 'start') {
            var act = p.chars[p.active].el, j, done = false;
            for (j = 0; j < p.dice.length && !done; j++) {
              if (p.dice[j] !== D.OMNI && p.dice[j] !== act) { p.dice[j] = D.OMNI; done = true; }
            }
            if (!done) for (j = 0; j < p.dice.length && !done; j++) if (p.dice[j] !== D.OMNI) { p.dice[j] = D.OMNI; done = true; }
          }
          break;
        case 'extraReroll': if (when === 'start') p.rerolls++; break;
        case 'recycle':
          if (when === 'start' && p.hand.length) { p.discard.push(p.hand.shift()); draw(S, p, 1); }
          break;
        case 'drawLow': if (when === 'draw' && p.hand.length <= 3) draw(S, p, 1); break;
        case 'drawEnd': if (when === 'end') draw(S, p, 1); break;
      }
    }
  }

  /* ============================ 行动 ============================ */
  // 展示与结算共用当前目标、增伤及元素反应。仅结算时消耗增益。
  function forecast(S, p, a) {
    var o = S.sides[1 - p.idx], me = p.chars[p.active], tg = o.chars[o.active];
    var sk = me.skills[a.t === 'atk' ? 0 : (a.t === 'skill' ? 1 : 2)];
    var el = sk.el, dmg = sk.dmg + p.mods.atkBonus;
    if (a.t === 'atk' && me.equip && me.equip.fx === 'atkAttach') el = me.el;
    if (a.t === 'atk' && hasSup(p, 'atkUp')) dmg++;
    if (a.t === 'skill' && hasSup(p, 'skillPing')) dmg++;
    if (a.t === 'burst' && me.equip && me.equip.fx === 'burstUp') dmg += 2;
    var shatter=tg.frozen&&(el==='pyro'||el===D.PHYS);
    var quicken=p.quicken&&(el==='electro'||el==='dendro');
    var seed=p.seed&&(el==='pyro'||el==='electro');
    if(shatter)dmg+=2;
    if(seed)dmg+=2;
    if(quicken)dmg++;
    var rx = D.reactionOf(tg.aura, el);
    if (rx) dmg += rx.dmg + (hasSup(p, 'reactUp') ? 1 : 0);
    var net = Math.max(0, damageAfterArmor(tg, dmg) - tg.shield);
    return { shatter:shatter,seed:seed,quicken:quicken,sk: sk, aura: tg.aura, el: el, dmg: dmg, rx: rx, net: net, loss: Math.min(tg.hp, net) };
  }
  function secondaryHit(S,side,i,n,label,el,piercing){
    var loss=dealDmg(S,side,i,n,piercing);
    pushFx(S,{kind:'attack',toSide:side.idx,toIdx:i,el:el,dmg:loss,reaction:label});
  }
  function triggerTalent(S,p,me){
    if(!me.talent||me.usedRound===S.round)return;
    me.usedRound=S.round;
    var o=S.sides[1-p.idx];
    switch(me.talent){
      case 'draw':draw(S,p,1);break;
      case 'heal':heal(S,p,1);break;
      case 'guard':me.shield++;break;
      case 'charge':me.energy=Math.min(B.ENERGY_MAX,me.energy+1);break;
      case 'rotate':p.mods.freeSwitch++;break;
      case 'tax':o.tax++;break;
      case 'convert':
        var j=p.dice.findIndex(function(_,i){return canTune(p,i);});
        if(j<0)return;
        p.dice[j]=D.OMNI;break;
      case 'splash':
        var index=-1;
        o.chars.forEach(function(ch,i){
          if(i!==o.active&&!ch.dead&&(index<0||ch.hp<o.chars[index].hp))index=i;
        });
        if(index<0)return;
        secondaryHit(S,o,index,1,'追击',me.el,true);break;
      default:return;
    }
    log(S,me.name+' · '+D.TALENTS[me.talent]);
  }
  function attack(S, p, a) {
    var o = S.sides[1 - p.idx], me = p.chars[p.active], tg = o.chars[o.active];
    var f = forecast(S, p, a), sk = f.sk, el = f.el, dmg = f.dmg, rx = f.rx;
    if (p.idx === 0) {
      if (rx) S.reactions = (S.reactions || 0) + 1;
      if (a.t === 'burst') S.bursts = (S.bursts || 0) + 1;
    }
    if (a.t === 'burst') me.energy = 0;
    p.mods.atkBonus = 0;
    if(f.shatter)tg.frozen=0;
    if(f.seed)p.seed=0;
    if(f.quicken)p.quicken--;
    if (rx) tg.aura = null;
    else if (D.AURA_ELS.indexOf(el) >= 0) tg.aura = el;
    log(S, p.name + '「' + me.name + '」' + sk.name + (rx ? ' → ' + rx.name : f.shatter?' → 破冰':'') + '，' + f.loss + ' 点' + (el === D.PHYS ? '物理' : EL[el].name) + '伤害');
    pushFx(S, { kind: 'attack', fromSide: p.idx, fromIdx: p.active, toSide: o.idx, toIdx: o.active, el: el, dmg: f.loss, burst: a.t === 'burst', skill:sk.name, actor:me.name, reaction: rx ? rx.name : f.shatter?'破冰':f.seed?'草原核':f.quicken?'激化':'' });
    if(rx && D.ECHO[el]){
      p.echo={el:el,uses:2};
      log(S,p.name+'唤醒'+glyph(el)+'星灵，持续 2 次结算');
    }
    dealDmg(S, o, o.active, dmg);
    if (a.t !== 'burst') me.energy = Math.min(B.ENERGY_MAX, me.energy + sk.energy);
    if (me.equip && me.equip.fx === 'energyOnAct') me.energy = Math.min(B.ENERGY_MAX, me.energy + 1);
    if (S.over) return;
    /* 反应附带效果 */
    if (rx) {
      if (rx.fx === 'knock' && !tg.dead && hasBench(o)) { S.pending[o.idx] = { death: false }; log(S, '　超载击退：' + o.name + ' 必须切换角色'); }
      else if (rx.fx === 'pierce') {
        o.chars.forEach(function(c,i){
          if(i!==o.active&&!c.dead)secondaryHit(S,o,i,1,'穿透',el,true);
        });
      }
      else if (rx.fx === 'quicken')p.quicken=2;
      else if (rx.fx === 'freeze' && !tg.dead) { tg.frozen = 1; log(S, '　冻结：' + tg.name + ' 本轮无法使用技能'); }
      else if (rx.fx === 'burn' && !tg.dead) { tg.burn = rx.arg; log(S, '　燃烧：' + tg.name + ' 接下来 ' + rx.arg + ' 回合每回合开始受 1 点伤害'); }
      else if (rx.fx === 'seed') p.seed=1;
      else if (rx.fx === 'spread') {
        var j, old = f.aura;
        for (j = 0; j < o.chars.length; j++) {
          if(j===o.active||o.chars[j].dead)continue;
          var bench=o.chars[j],chain=D.reactionOf(bench.aura,old);
          bench.aura=chain?null:old;
          if(chain){
            if(p.idx===0)S.reactions=(S.reactions||0)+1;
            if(chain.fx==='seed')p.seed=1;
            if(chain.fx==='quicken')p.quicken=2;
            if(chain.fx==='freeze')bench.frozen=1;
            if(chain.fx==='burn')bench.burn=chain.arg;
            if(chain.fx==='pierce')o.chars.forEach(function(c,i){
              if(i!==j&&!c.dead)secondaryHit(S,o,i,1,'穿透',old,true);
            });
          }
          secondaryHit(S,o,j,1+(chain?chain.dmg:0),chain?chain.name:'扩散',old);
        }
        log(S, '　扩散：' + (old ? EL[old].name : '') + '元素洒向对手其余角色');
      } else if (rx.fx === 'crystal') { me.shield += 1; log(S, '　结晶：' + me.name + ' 获得 1 点护盾'); }
    }
    if (S.over) return;
    if(a.t==='skill')triggerTalent(S,p,me);
    if(S.over)return;
    /* 元素爆发附带效果 */
    if (a.t === 'burst') {
      var bf = D.BURST_FX[me.el];
      if (bf) {
        if (bf.fx === 'splash') {
          var k, c2 = [];
          for (k = 0; k < o.chars.length; k++) if (k !== o.active && !o.chars[k].dead) c2.push(k);
          if (c2.length) { var si = pick(c2, S.rng); log(S, '　' + bf.text); secondaryHit(S,o,si,bf.arg,'余烬',me.el); }
        } else if (bf.fx === 'heal') { log(S, '　' + bf.text); heal(S, p, bf.arg); }
        else if (bf.fx === 'freeze' && !tg.dead) { tg.frozen = 1; log(S, '　' + bf.text); }
        else if (bf.fx === 'tax') { o.tax += bf.arg; log(S, '　' + bf.text); }
        else if (bf.fx === 'knock' && !tg.dead && hasBench(o)) { S.pending[o.idx] = { death: false }; log(S, '　' + bf.text); }
        else if (bf.fx === 'burn' && !tg.dead) { tg.burn = bf.arg; log(S, '　' + bf.text); }
        else if (bf.fx === 'shield') { me.shield += bf.arg; log(S, '　' + bf.text); }
      }
    }
  }

  function playCard(S, p, a) {
    var key = a.key, i = p.hand.indexOf(key);
    if (i < 0) return;
    var c = D.CARDS[key];
    if (!c) return;
    p.hand.splice(i, 1);
    var o = S.sides[1 - p.idx], me = p.chars[p.active];
    log(S, p.name + ' 打出「' + nameOf(key) + '」');
    var cardFx={kind:'card',fromSide:p.idx,toSide:p.idx,toIdx:p.active,label:nameOf(key),key:key};
    pushFx(S,cardFx);
    switch (c.fx) {
      case 'draw': draw(S, p, c.n); break;
      case 'atkBonus': p.mods.atkBonus += c.n; break;
      case 'discardOpp': oppDiscard(S, o, c.n); break;
      case 'taxOpp': o.tax += c.n; log(S, '　' + o.name + ' 下次行动骰耗 +' + c.n); break;
      case 'drawHeal': draw(S, p, c.n); heal(S, p, c.n); break;
      case 'snipe': {
        var ti = (a.to == null) ? bestTarget(o) : a.to;
        if (ti >= 0 && o.chars[ti] && !o.chars[ti].dead) {
          cardFx.toSide=o.idx;cardFx.toIdx=ti;
          log(S, '　命中 ' + o.chars[ti].name);secondaryHit(S,o,ti,c.n,'定点','phys');
        }
        break;
      }
      case 'rerollAll': p.rerollAll += c.n; break;
      case 'breakSupport':
        if (o.supports.length) { var sk = o.supports.shift(); o.discard.push(sk.key); log(S, '　拆掉对手支援「' + nameOf(sk.key) + '」'); }
        else oppDiscard(S, o, 1);
        break;
      case 'discount': p.mods.discount += c.n; break;
      case 'strike': cardFx.toSide=o.idx;cardFx.toIdx=o.active;secondaryHit(S,o,o.active,c.n,'冲击','phys'); break;
      case 'drawTax': draw(S, p, c.n); o.tax += 1; log(S, '　' + o.name + ' 下次行动骰耗 +1'); break;
      case 'freeSwitch': p.mods.freeSwitch += c.n; break;
      case 'drawPerSup': draw(S, p, c.n + p.supports.length); break;
      case 'drawDiscount': draw(S, p, c.n); p.mods.discount += 1; break;
      case 'cycle': if (p.hand.length) { p.discard.push(p.hand.shift()); draw(S, p, 2); } break;
      case 'heal': heal(S, p, c.n); break;
      case 'omniPerRound': case 'skillDiscount': case 'drawEnd': case 'atkUp': case 'switchFree':
      case 'skillPing': case 'extraReroll': case 'drawLow': case 'recycle': case 'reactUp':
      case 'omniOne': case 'omniAv':
        if (p.supports.length >= B.SUPPORT_MAX) { p.discard.push(p.supports.shift().key); }
        p.supports.push({ key: key, fx: c.fx, hp: c.hp, n: c.n });
        break;
      case 'energyOnAct': case 'burstUp': case 'armor': case 'atkAttach':
        if(me.equip)p.discard.push(me.equip.key);
        me.equip = { key: key, fx: c.fx, n: c.n };
        log(S, '　' + me.name + ' 装备「' + nameOf(key) + '」');
        break;
    }
    if(c.kind==='event')p.discard.push(key);
  }

  function canTune(p,i) {
    return !!p.dice[i] && p.dice[i]!==D.OMNI && p.dice[i]!==p.chars[p.active].el;
  }
  function tune(S,p,a) {
    var i=p.hand.indexOf(a.key);
    if(i<0||!canTune(p,a.die))return false;
    p.discard.push(p.hand.splice(i,1)[0]);
    var el=p.chars[p.active].el;
    p.dice[a.die]=el;
    pushFx(S,{kind:'tune',die:a.die,fromSide:p.idx});
    log(S,p.name+'弃掉「'+nameOf(a.key)+'」，调为'+glyph(el)+'骰');
    return true;
  }
  function exec(S, p, a) {
    if (!a || a.type === 'end') {
      if(S.nextFirst==null)S.nextFirst=p.idx;
      p.ended=true;
      pushFx(S,{kind:'end',fromSide:p.idx,first:S.nextFirst===p.idx});
      log(S,p.name+'结束回合'+(S.nextFirst===p.idx?'，获得下回合先手':''));
      return;
    }
    if(a.type==='tune'){tune(S,p,a);return;}
    var c = costOf(S, p, a);
    if (!canPay(p, c)) { p.ended = true; log(S, p.name + ' 骰子不足，结束回合'); return; }
    pay(p, c);
    p.spent += c.total;
    p.mods.discount = 0;
    p.tax = 0;
    if (a.type === 'card') {
      playCard(S,p,a);
      if(p.isAI&&p.rerollAll>0&&p.dice.length){p.rerollAll--;rollDice(S,p,p.dice.length);}
    }
    else if (a.type === 'switch') {
      if (p.mods.freeSwitch > 0) p.mods.freeSwitch--;
      else if (hasSup(p, 'switchFree')) p.switchedFree = true;
      p.voluntarySwitch=true;
      doSwitch(S, p, a.to, false);
    } else {p.voluntarySwitch=false;attack(S,p,a);}
  }

  function legal(S, p) {
    var out = [], me = p.chars[p.active], i;

    var pd = pendingOf(S, p.idx);
    if (pd) {
      for (i = 0; i < 3; i++) if (i !== p.active && !p.chars[i].dead) out.push({ type: 'switch', to: i });
      if (!out.length) out.push({ type: 'end' });
      return out;
    }
    if (p.ended||me.dead) return [{ type: 'end' }];
    if (!(me.frozen > 0)) {
      var ts = ['atk', 'skill', 'burst'];
      for (i = 0; i < 3; i++) {
        var a = { type: 'act', t: ts[i] };
        if (ts[i] === 'burst' && me.energy < B.ENERGY_MAX) continue;
        if (canPay(p, costOf(S, p, a))) out.push(a);
      }
    }
    for (i = 0; i < 3; i++) {
      if (i === p.active || p.chars[i].dead) continue;
      var sw = { type: 'switch', to: i };
      if (canPay(p, costOf(S, p, sw))) out.push(sw);
    }
    var seen = {};
    for (i = 0; i < p.hand.length; i++) {
      var k = p.hand[i];
      if (seen[k]) continue;
      seen[k] = 1;
      var ca = { type: 'card', key: k };
      if (canPay(p, costOf(S, p, ca))) out.push(ca);
    }
    out.push({ type: 'end' });
    return out;
  }

  /* ============================ 回合流程 ============================ */
  function forceEnd(S) {
    var a = totalHp(S.sides[0]), b = totalHp(S.sides[1]);
    S.over = true;
    S.winner = a > b ? 0 : (b > a ? 1 : -1);
    log(S, '回合上限：按剩余生命判定胜负');
  }

  function startRound(S) {
    S.round++;
    if (S.round > B.ROUND_CAP) { forceEnd(S); return; }
    S.turn=S.first; S.nextFirst=null; S.aiRolled=false;
    for (var i = 0; i < 2; i++) {
      var p = S.sides[i], j;
      p.voluntarySwitch=false;
      p.spent = 0; p.ended = false; p.tax = 0; p.switchedFree = false;
      p.mods = { atkBonus: 0, discount: 0, freeSwitch: 0 };
      p.rerolls = B.REROLLS; p.rerollAll = 0;
      /* 支援耐久：每回合开始 -1 */
      for (j = p.supports.length - 1; j >= 0; j--) {
        p.supports[j].hp--;
        if (p.supports[j].hp <= 0) {
          log(S, '　支援「' + nameOf(p.supports[j].key) + '」耐久耗尽');
          p.discard.push(p.supports[j].key);
          p.supports.splice(j, 1);
        }
      }
      /* 燃烧 */
      for (j = 0; j < 3; j++) {
        var ch = p.chars[j];
        if (ch.burn > 0 && !ch.dead) {
          ch.burn--;
          log(S, ch.name + ' 燃烧受到 1 点伤害');
          secondaryHit(S,p,j,1,'燃烧','pyro');
          if (S.over) return;
        }
      }
      rollDice(S,p,B.DICE);
      supFx(S, p, 'start');
      if(S.round>1)draw(S,p,B.DRAW);
      supFx(S, p, 'draw');
    }
    S.phase = 'reroll';
    log(S, '—— 第 ' + S.round + ' 回合 · 先手 ' + S.sides[S.first].name + ' ——');
  }

  function endRound(S) {
    S.first=S.nextFirst;
    // 先结束的一方先结算星灵。新反应会覆盖原来的星灵。
    for(var n=0;n<2;n++){
      var p=S.sides[n?1-S.first:S.first],o=S.sides[1-p.idx],echo=p.echo;
      supFx(S,p,'end');
      if(echo){
        var fx=D.ECHO[echo.el],ch=p.chars[p.active];
        log(S,p.name+glyph(echo.el)+'星灵 · '+D.ECHO_TEXT[fx]);
        if(fx==='heal')heal(S,p,1);
        else if(fx==='shield'&&!ch.dead){
          ch.shield++;
          pushFx(S,{kind:'shield',toSide:p.idx,toIdx:p.active,val:1});
        }else if(fx==='strike'){
          var loss=dealDmg(S,o,o.active,1);
          pushFx(S,{kind:'attack',fromSide:p.idx,fromIdx:p.active,toSide:o.idx,toIdx:o.active,el:echo.el,dmg:loss,reaction:'星灵'});
        }
        if(!--echo.uses)p.echo=null;
        if(S.over)return;
      }
      p.chars.forEach(function(c){c.frozen=0;});
      p.dice=[];p.locks=[];
    }
    if(S.trial){S.over=true;S.winner=-1;return;}
    startRound(S);
  }

  function aiPickSwitch(S, p) {
    var best = -1, bs = -1e9, i;
    for (i = 0; i < p.chars.length; i++) {
      var c = p.chars[i];
      if (i === p.active || c.dead) continue;
      var s = c.hp + c.shield * 0.5 + c.energy * 1.5 + S.rng();
      if (s > bs) { bs = s; best = i; }
    }
    return best;
  }

  function replacements(S){
    if(S.over)return 'over';
    for(var i=0;i<2;i++){
      var side=S.sides[i];
      if(S.pending[i]&&side.isAI){
        doSwitch(S,side,aiPickSwitch(S,side),true);
        S.pending[i]=null;
      }
    }
    return S.pending[0]||S.pending[1]?'pending':'ok';
  }
  // 一次只结算当前行动者。手牌、调骰为快速行动，出招、换人与结束交出行动权。
  function step(S,a0,a1){
    if(!S||S.over)return 'over';
    if(S.phase!=='action')return 'wait';
    var ready=replacements(S);
    if(ready!=='ok')return ready;
    var i=S.turn,p=S.sides[i],o=S.sides[1-i],a=i?a1:a0;
    if(!a||p.ended)return 'wait';
    if(a.type==='tune'){
      if(!canTune(p,a.die)||p.hand.indexOf(a.key)<0)return 'wait';
    }else if(!legal(S,p).some(function(b){
      return a.type===b.type&&a.t===b.t&&a.key===b.key&&(a.type!=='switch'||a.to===b.to);
    }))return 'wait';
    if(a.type==='card'&&D.CARDS[a.key].fx==='snipe'&&a.to!=null&&(!o.chars[a.to]||o.chars[a.to].dead))return 'wait';
    exec(S,p,a);
    if(!S.over){
      if(p.ended&&o.ended)endRound(S);
      else if(a.type!=='card'&&a.type!=='tune'&&!o.ended)S.turn=o.idx;
    }
    return replacements(S);
  }

  /* ============================ AI ============================ */
  function fxValue(fx) {
    switch (fx) {
      case 'knock': return 2;
      case 'freeze': return 2;
      case 'tax': return 1.6;
      case 'burn': return 1.6;
      case 'heal': return 1;
      case 'shield': return 1;
      case 'splash': return 1;
    }
    return 0;
  }
  function scoreCard(S, p, a) {
    var c = D.CARDS[a.key], o = S.sides[1 - p.idx], me = p.chars[p.active], tg = o.chars[o.active];
    var left = p.dice.length - c.cost, miss = me.maxHp - me.hp, v = 0;
    switch (c.fx) {
      case 'draw': v = (p.hand.length >= 8 ? 0.6 : 1.3) * c.n; break;
      case 'atkBonus': v = left >= 3 ? 9 * c.n : 1; break;
      case 'discardOpp': v = o.hand.length ? 4.5 * c.n : 0.3; break;
      case 'taxOpp': v = 5 * c.n; break;
      case 'drawHeal': v = 1.3 * c.n + (miss > 0 ? 5 : 0); break;
      case 'snipe': { var ti = bestTarget(o), t2 = ti >= 0 ? o.chars[ti] : null; v = t2 ? (c.n >= t2.hp + t2.shield ? 30 : 7 * c.n) : 0; break; }
      case 'rerollAll': v = 2.5; break;
      case 'breakSupport': v = o.supports.length ? 6 : (o.hand.length ? 3 : 0.5); break;
      case 'discount': v = left >= 2 ? 3.5 * c.n : 0.5; break;
      case 'strike': v = 10 * c.n + (c.n >= tg.hp + tg.shield ? 30 : 0); break;
      case 'drawTax': v = 1.3 * c.n + 5; break;
      case 'freeSwitch': v = 2.5; break;
      case 'drawPerSup': v = 1.3 * (c.n + p.supports.length); break;
      case 'drawDiscount': v = 1.3 * c.n + 3; break;
      case 'cycle': v = (p.hand.length >= 2 && p.hand.length < 9) ? 2 : 0.2; break;
      case 'heal': v = miss > 0 ? 6 * Math.min(c.n, miss) : 0.2; break;
      case 'omniPerRound': v = 8; break;
      case 'omniAv': v = 10; break;
      case 'skillDiscount': v = 7; break;
      case 'drawEnd': v = 5.5; break;
      case 'atkUp': v = 5; break;
      case 'switchFree': v = 3; break;
      case 'skillPing': v = 6; break;
      case 'extraReroll': v = 5; break;
      case 'drawLow': v = 4; break;
      case 'recycle': v = 4; break;
      case 'reactUp': v = 5.5; break;
      case 'omniOne': v = 4.5; break;
      case 'energyOnAct': v = me.energy < B.ENERGY_MAX ? 6 : 3; break;
      case 'burstUp': v = 6.5; break;
      case 'armor': v = 6.5; break;
      case 'atkAttach': v = 5; break;
    }
    return v;
  }
  function scoreAction(S, p, a) {
    var o = S.sides[1 - p.idx], me = p.chars[p.active], tg = o.chars[o.active];
    var cost = costOf(S, p, a).total, i;
    if (a.type === 'end') return 0;
    if (a.type === 'switch') {
      var to = p.chars[a.to], s = 0.2;
      if (me.hp + me.shield <= 3) s += 3.5;
      if (to.energy >= B.ENERGY_MAX && me.energy < B.ENERGY_MAX) s += 1.2;
      for (i = 0; i < p.dice.length; i++) if (p.dice[i] === to.el) s += 0.25;
      if (to.hp <= 2) s -= 1.5;
      if(!me.frozen&&me.energy<B.ENERGY_MAX&&tg.aura&&!D.reactionOf(tg.aura,me.el)&&
          D.reactionOf(tg.aura,to.el)&&p.dice.length>=cost+B.SKILL.el+B.SKILL.any&&
          p.dice.filter(function(d){return d===D.OMNI||d===to.el;}).length+p.hand.length>=B.SKILL.el)s+=24;
      return s - cost * 0.6;
    }
    if (a.type === 'card') return scoreCard(S, p, a) - cost;
    var f = forecast(S, p, a), rx = f.rx, eff = f.net, v = eff * 10;
    if (eff >= tg.hp) v += 40;
    if (a.t === 'burst') {
      v += 8;
      var bf = D.BURST_FX[me.el];
      if (bf) v += fxValue(bf.fx) * 6;
    } else v += 1.5;
    if (rx) {
      if (rx.fx === 'knock' || rx.fx === 'freeze' || rx.fx === 'pierce') v += 6;
      else if (rx.fx === 'burn') v += 5;
      else if (rx.fx === 'seed') v += 4;
      else v += 3;
    }
    return v - cost * 1.2;
  }
  // 按下一手能打出的招式给铺垫计分。只复制公开状态及自己的手牌，
  // 不翻牌库、不读对方手牌、不推进实战的随机数。
  function nextStrike(S,p,a){
    // 只往前推一手，假设对手还未换人。复用实际结算以正确移除附着、盾和一次性效果。
    var ahead={round:S.round,log:[],fx:[],pending:[null,null],rng:function(){return .5;}};
    ahead.sides=S.sides.map(function(side){
      return Object.assign({},side,{
        chars:side.chars.map(function(c){return Object.assign({},c);}),
        supports:side.supports.slice(),mods:Object.assign({},side.mods),discard:[],
        hand:side===p?p.hand.slice():new Array(side.hand.length),deck:new Array(B.HAND_MAX),
        dice:side===p?p.dice.slice():new Array(side.dice.length),locks:side.locks.slice(),isAI:false
      });
    });
    var q=ahead.sides[p.idx],enemy=ahead.sides[1-p.idx];
    exec(ahead,q,a);
    var me=q.chars[q.active],target=enemy.chars[enemy.active],best=0;
    if(ahead.over||me.frozen||ahead.pending[enemy.idx])return 0;
    var colors=q.dice.filter(function(d){return d===me.el||d===D.OMNI;}).length;
    me.skills.forEach(function(sk){
      if(sk.t==='burst'&&me.energy<B.ENERGY_MAX)return;
      var move={type:'act',t:sk.t},need=costOf(ahead,q,move);
      var tune=Math.max(0,need.el-colors);
      if(q.dice.length<need.total||tune>q.hand.length)return;
      var f=forecast(ahead,q,move);
      var value=f.loss*9+(f.rx?9:0)-tune*3+(f.loss>=target.hp?18:0);
      best=Math.max(value,best);
    });
    if(a.type==='switch'&&!enemy.ended&&enemy.dice.length>=3)best-=me.hp+me.shield<=3?19:5;
    return Math.max(0,best);
  }
  function planScore(S,p,a){
    var score=scoreAction(S,p,a);
    var me=p.chars[p.active],o=S.sides[1-p.idx],tg=o.chars[o.active];
    if(a.type==='end')return o.ended?0:2.5;
    if(a.type==='act'){
      var f=forecast(S,p,a);
      if(f.loss>=tg.hp)return score+60;
      if(p.mode==='rush')score+=5;
      if(p.mode==='relay'&&f.rx)score+=7;
      if(me.talent&&me.usedRound!==S.round&&a.t==='skill')score+=4;
    }
    if(a.type==='card'){
      var card=D.CARDS[a.key];
      if(card.kind==='support'&&hasSup(p,card.fx)&&card.fx!=='omniPerRound')score-=12;
      if(card.kind==='equip'&&me.equip&&me.equip.key===a.key)score-=18;
      if(card.fx==='rerollAll'&&!rerollChoices(p).length)return -1;
      if(card.fx==='strike'&&tg.hp+tg.shield<=damageAfterArmor(tg,card.n))return 120;
      if(card.fx==='snipe'&&o.chars.some(function(c){return !c.dead&&c.hp+c.shield<=card.n;}))return 120;
      if(p.mode==='guard'&&((/heal/i.test(card.fx)&&me.hp<9)||card.fx==='armor'))score+=9;
      if(p.mode==='rush'&&/^(atkBonus|strike|snipe)$/.test(card.fx))score+=4;
    }
    if(a.type==='switch'){
      if(p.mode==='relay'&&D.reactionOf(tg.aura,p.chars[a.to].el))score+=5;
      if(p.voluntarySwitch&&!me.frozen)return -5;
    }
    return score+nextStrike(S,p,a)*(a.type==='act' ? .62 : a.type==='switch' ? .72 : .83);
  }
  function aiAction(S, p) {
    var acts = legal(S, p);
    if (!acts.length) return { type: 'end' };
    if (p.mode === 'random') {
      var nz = acts.filter(function (a) { return a.type !== 'end'; });
      return (nz.length && S.rng() < 0.85) ? nz[Math.floor(S.rng() * nz.length) % nz.length] : { type: 'end' };
    }
    var best = acts[0], bs = -1e9;
    for (var i = 0; i < acts.length; i++) {
      var sc = planScore(S, p, acts[i]) + S.rng() * .35;
      if (sc > bs) { bs = sc; best = acts[i]; }
    }
    // 只在调色后确实够打出战技或爆发时才弃牌，留住更有价值的支援。
    var ch=p.chars[p.active],skill=ch.skills[ch.energy>=B.ENERGY_MAX?2:1];
    var cost=costOf(S,p,{type:'act',t:skill.t});
    if(bs<100 && best.type!=='switch' && !ch.frozen && p.hand.length && cost.total<=p.dice.length && !canPay(p,cost) &&
        !(best.type==='act'&&forecast(S,p,best).net>=S.sides[1-p.idx].chars[S.sides[1-p.idx].active].hp)){
      var spare=[];
      p.dice.forEach(function(_,j){if(canTune(p,j))spare.push(j);});
      if(spare.length&&cost.el<=p.dice.length-spare.length+p.hand.length){
        var low=p.hand.reduce(function(a,b){
          return scoreCard(S,p,{key:a})<=scoreCard(S,p,{key:b})?a:b;
        });
        return {type:'tune',key:low,die:spare[0]};
      }
    }
    return best;
  }

  /* ============================ 自对打模拟 ============================ */
  function sim(n, opts) {
    opts = opts || {};
    var P = opts.pool || pool(), mode = opts.mode || 'relay';
    var m0 = opts.mode0 || mode, m1 = opts.mode1 || mode;
    var seed = opts.seed == null ? 20240607 : opts.seed;
    var games = 0, firstWins = 0, rounds = 0, draws = 0, capped = 0, i;
    var sideWins = [0, 0];
    var hist = {};
    for (i = 0; i < n; i++) {
      var S = newGame({ seed: seed + i * 7919, pool: P, mode0: m0, mode1: m1, first: i % 2, name0: '甲', name1: '乙' });
      var initFirst = S.first;   // 开局先手方（endRound 每回合会改 S.first，统计必须用开局值）
      var guard = 0;
      while (!S.over && guard++ < 6000) {
        if (S.phase === 'reroll') {
          autoReroll(S, S.sides[0]);
          autoReroll(S, S.sides[1]);
          S.phase = 'action';
        }
        var move=aiAction(S,S.sides[S.turn]);
        step(S,S.turn===0?move:null,S.turn===1?move:null);
      }
      games++;
      rounds += S.round;
      hist[S.round] = (hist[S.round] || 0) + 1;
      if (!S.over||S.round > B.ROUND_CAP) capped++;
      if (S.winner < 0) draws++;
      else { sideWins[S.winner]++; if (S.winner === initFirst) firstWins++; }
    }
    var keys = Object.keys(hist), minR = 999, maxR = 0;
    for (i = 0; i < keys.length; i++) { minR = Math.min(minR, +keys[i]); maxR = Math.max(maxR, +keys[i]); }
    return {
      games: games, mode: mode, mode0: m0, mode1: m1,
      firstWinRate: games ? Math.round(firstWins / games * 1000) / 10 : 0,
      sideWins: sideWins,
      avgRounds: games ? Math.round(rounds / games * 100) / 100 : 0,
      minRounds: minR, maxRounds: maxR, draws: draws, capped: capped, hist: hist
    };
  }

  /* ============================ 界面 ============================ */
  var FILE = 'duel.json';
  var layer = null, opened = false, sub = null, S = null;
  var marks = {}, sel = [null, null, null];
  var rival=0;
  var statLoaded = false, deck=preset(0), aiTimer=0;
  var stat = { win: 0, lose: 0, draw: 0, reactions: 0, bursts: 0, flawless: 0 };
  var cache = null;
  var saved = null;          // P2-17：存档里没打完的那一局（{v,seed,marks,S}），open() 时接回来
  var unsaved = false;       // 内存里的 saved 比磁盘新（写盘失败 / 没有 Native 桥）：loadStat 不许拿旧存档盖掉它
  var timers = [];           // P1-6：open()/close() 起的所有定时器句柄，close() 必须能一把掐掉
  var lastPhase = '';        // t45：上一帧渲染出的阶段（'' = 刚开层 / 刚关层，首屏不叠内容动效）

  function later(fn, ms) {
    var id = w.setTimeout(function () {
      var i = timers.indexOf(id);
      if (i >= 0) timers.splice(i, 1);   // 触发过就摘掉，长时间开着也不涨数组
      fn();
    }, ms);
    timers.push(id);
    return id;
  }
  function clearTimers() {
    for (var i = 0; i < timers.length; i++) { try { w.clearTimeout(timers[i]); } catch (e) { /* 句柄已失效 */ } }
    timers.length = 0;
  }

  function modelMap() {
    if (cache) return cache;
    var P = pool(), m = {}, i;
    for (i = 0; i < P.length; i++) m[P[i].key] = P[i];
    cache = m;
    return m;
  }
  function loadStat() {
    statLoaded = true;
    try {
      var N = w.Native;
      if (!N || !N.readFile) return;
      var raw = N.readFile(FILE);
      if (!raw) return;
      var o = JSON.parse(raw);
      if (o && typeof o.win === 'number') {
        Object.keys(stat).forEach(function (key) { stat[key] = Number(o[key]) || 0; });
      }
      var selected=o&&expandDeck(o.deck);
      if(validDeck(selected))deck=selected;
      if(o&&D.RIVALS[o.rival])rival=+o.rival;
      if (o && o.sel && o.sel.length === 3) sel = o.sel.slice();
      if (!unsaved) saved = (o && o.game && typeof o.game === 'object') ? o.game : null;
    } catch (e) { /* 存档坏了就当没有 */ }
  }
  /** 写存档。game === undefined 表示只写战绩 / 阵容、不动对局快照；null 表示清掉快照；对象表示写入快照。 */
  function persist(game) {
    if(online)return;
    if (game !== undefined) { saved = game; unsaved = true; }   // 先更内存：就算没有 Native 桥，本会话内再开层也能接回来
    try {
      var N = w.Native;
      if (!N || !N.writeFile) return;
      N.writeFile(FILE, JSON.stringify(Object.assign({}, stat, { sel: sel, deck:deck, rival:rival, game: saved })));
      unsaved = false;
    } catch (e) { /* 写不进去不影响对局 */ }
  }
  function saveStat() { persist(); }

  /** P2-17：把内存里的对局压成可 JSON 的快照。rng / pool / fx 不进存档：rng 靠 state() 单独带，pool 恢复时重取，fx 是过场特效。 */
  function snapNow() {
    try {
      if (!S || S.over) return null;
      var c = {}, k;
      for (k in S) { if (k === 'rng' || k === 'pool' || k === 'fx') continue; c[k] = S[k]; }
      // 深拷贝：存档对象不能和活着的 S / marks 共用引用，否则后续写存档会把内存里的新状态一起带走
      return { v: 2, seed: (S.rng && S.rng.state) ? S.rng.state() : 1, marks: JSON.parse(JSON.stringify(marks)), S: JSON.parse(JSON.stringify(c)) };
    } catch (e) { return null; }
  }
  /** P2-17：关层 / 回菜单前把整局写回存档。内存里没有对局时别碰存档里的快照（换个阵容不等于放弃上一局）。 */
  function saveGame() {
    if(online)return;
    if(S&&(S.practice||S.trial))return;
    if (!S) { persist(); return; }
    persist(S.over ? null : snapNow());
  }
  /** P2-17：把快照还原成能继续打的 S。任何一处形状不对就整份作废（宁可回菜单，也不要半截对局）。 */
  function restoreGame(g) {
    try {
      if (!g || (g.v !== 1 && g.v !== 2) || !g.S) return null;
      // 深拷贝一份再接回内存：存档对象（saved）不能和活着的 S 共用引用，否则后面写存档会把 rng / pool 一起序列化进去
      var T = JSON.parse(JSON.stringify(g.S)), i, k;
      if (T.over || !T.sides || T.sides.length !== 2) return null;
      if (T.phase !== 'opening' && T.phase !== 'reroll' && T.phase !== 'action') return null;
      if (typeof T.round !== 'number' || (T.first !== 0 && T.first !== 1)) return null;
      var map = modelMap();
      for (i = 0; i < 2; i++) {
        var p = T.sides[i];
        if (!p || !p.chars || p.chars.length !== 3) return null;
        if (!p.hand || !p.deck || !p.discard || !p.supports || !p.dice || !p.mods) return null;
        if(g.v===1){
          // 旧引擎会把刚上场的支援与装备也加入弃牌堆，迁移时移走重复计入的那份。
          p.supports.concat(p.chars.map(function(c){return c.equip;})).forEach(function(card){
            if(!card)return;
            var at=p.discard.lastIndexOf(card.key);
            if(at>=0)p.discard.splice(at,1);
          });
        }
        if (!Array.isArray(p.locks))p.locks=[];
        if(!p.chars[p.active]||p.hand.concat(p.deck,p.discard).some(function(k){return !D.CARDS[k];}))return null;
        for (k = 0; k < 3; k++) {
          var ch = p.chars[k];
          if (!ch || typeof ch.hp !== 'number' || !(ch.maxHp > 0)) return null;
          if (!ch.skills || ch.skills.length !== 3) {
            var m = map[ch.key];
            if (!m || !D.skillsOf) return null;
            ch.skills = D.skillsOf(m);
          }
        }
      }
      T.rng = mkRng(typeof g.seed === 'number' ? g.seed : 1);
      T.pool = pool();
      T.fx = [];
      if (!T.log) T.log = [];
      // 旧版同时行动的进行中对局，从尚未结束的一方接续。
      if(T.turn!==0&&T.turn!==1){
        T.turn=T.sides[0].ended?1:0;
        T.nextFirst=T.sides[0].ended?0:T.sides[1].ended?1:null;
        delete T.queue;delete T.order;
      }
      if (!T.pending || T.pending.length !== 2) T.pending = [null, null];

      return T;
    } catch (e) { return null; }
  }

  function ensure() {
    if (layer) return layer;
    layer = doc.createElement('section');
    layer.className = 'duel dl-wide';
    layer.hidden = true;
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('aria-label', '模型对决');
    layer.addEventListener('click', onClick);
    doc.body.appendChild(layer);
    return layer;
  }

  function glyph(k) { return (EL[k] && EL[k].glyph) || '?'; }
  function cssOf(k) { return w.DuelStage.colors[k] || '#b3c5de'; }

  function icon(k){return w.DuelStage.icon(k);}
  function emblem(el){
    return '<b class="dl-el" style="--el:'+cssOf(el)+'" aria-label="'+EL[el].name+'">'+icon(el)+'</b>';
  }
  function face(m,lazy){
    var a=w.GamePacks.duel&&w.DuelStage.profile(m),src=w.DuelStage.portrait(m);
    var style=a?'--x:'+a.x+'%;--y:'+a.y+'%;':'';
    return '<span class="dl-face'+(a?'':' dl-legacy')+'" style="'+style+'">'+
      (src?'<img alt="" draggable="false" '+(lazy?'loading="lazy" ':'')+'src="'+esc(src)+'">':icon(m.el||D.elOf(m)))+'</span>';
  }
  function headshots(list){
    return '<span class="dl-faces">'+list.map(function(m){
      return '<i style="--el:'+cssOf(m.el||D.elOf(m))+'">'+face(m)+'</i>';
    }).join('')+'</span>';
  }
  function myTurn(){
    return S&&!S.over&&S.phase==='action'&&!pendingOf(S,0)&&!S.sides[0].ended&&S.turn===0;
  }
  function charHtml(p,i,mine){
    var ch=p.chars[i],act=i===p.active,lead=S.phase==='opening'&&mine;
    var change=lead||(mine&&!sub&&!act&&!ch.dead&&(pendingOf(S,0)||
      (myTurn()&&canPay(p,costOf(S,p,{type:'switch'})))));
    var el=cssOf(ch.el),badges='',energy='';
    if(ch.aura)badges+='<i style="background:'+cssOf(ch.aura)+'">'+glyph(ch.aura)+'</i>';
    if(ch.shield)badges+='<i>盾'+ch.shield+'</i>';
    if(ch.frozen)badges+='<i>冻</i>';
    if(ch.burn)badges+='<i>燃'+ch.burn+'</i>';
    if(ch.equip)badges+='<i>装</i>';
    if(S&&S.trial&&!mine&&act&&!ch.dead){
      if(ch.energy>=B.ENERGY_MAX&&canPay(p,costOf(S,p,{type:'act',t:'burst'})))badges+='<i class="dl-threat">下步打4</i>';
    }
    for(var j=0;j<B.ENERGY_MAX;j++)energy+='<i class="'+(j<ch.energy?'f':'')+'"></i>';
    var target=!mine&&sub&&sub.kind==='target';
    return '<button class="dl-ch'+(act?' on':'')+(ch.dead?' dead':'')+'" style="--el:'+el+'" data-side="'+p.idx+'" data-i="'+i+'" '+
      (mine?'data-dl="'+(lead?'lead':'switch')+'" '+(change?'':'disabled'):
        target?'data-dl="target" '+(ch.dead?'disabled':''):'data-dl="inspect"')+' aria-label="'+
      esc(ch.name+' · '+glyph(ch.el)+' · 生命 '+ch.hp+' · 能量 '+ch.energy+(act?' · 出战':''))+'">'+
      face(ch)+
      '<b class="dl-hpn">'+ch.hp+'</b>'+emblem(ch.el)+
      '<span class="dl-en">'+energy+'</span><span class="dl-badges">'+badges+'</span>'+
      '<span class="dl-ch-nm">'+(ch.dead?'已倒下':esc(ch.name))+'</span>'+
      '<span class="dl-hp"><i style="width:'+100*ch.hp/ch.maxHp+'%"></i></span></button>';
  }
  function row(p){
    return '<div class="dl-row">'+p.chars.map(function(_,i){return charHtml(p,i,!p.idx);}).join('')+'</div>';
  }
  function diceHtml(p,tuning){
    var roll=S.phase==='reroll',active=roll?p.rerolls:myTurn();
    return '<div class="dl-dice'+(p.dice.length>10?' extra dozen':p.dice.length>8?' extra':'')+'">'+p.dice.map(function(k,i){
      var selected=roll?!!marks[i]:p.locks.indexOf(i)!==-1;
      var enabled=!pendingOf(S,0)&&active&&(!tuning||canTune(p,i));
      var action=tuning?'tune':roll?'die':'lock';
      return '<button type="button" class="dl-die'+(selected&&!tuning?' mark':'')+'" data-dl="'+action+'" data-i="'+i+'" '+
        (enabled?'':'disabled')+' aria-pressed="'+selected+'" aria-label="'+EL[k].name+'骰'+(tuning?'调色':roll?(selected?'已选重掷':'选择重掷'):(selected?'已锁定':'锁定'))+
        '" data-element="'+k+'" style="--el:'+cssOf(k)+'"><canvas width="112" height="112" aria-hidden="true"></canvas><span>'+glyph(k)+'</span></button>';
    }).join('')+(p.dice.length?'':'<span>骰子已用完</span>')+'</div>';
  }
  function supHtml(p){
    var items=p.supports.map(function(s){
      return '<i class="dl-token" title="'+esc(nameOf(s.key))+'">'+w.DuelBoard.art(s.key)+'<b>'+s.hp+'</b></i>';
    });
    if(p.echo)items.push('<i class="dl-token" style="--el:'+cssOf(p.echo.el)+'">'+icon(p.echo.el)+'<b>'+p.echo.uses+'</b></i>');
    if(p.seed)items.push('<i class="dl-token" style="--el:#e3e89c">'+icon('dendro')+'<b>+2</b></i>');
    if(p.quicken)items.push('<i class="dl-token" style="--el:#aff7b4">'+icon('electro')+'<b>'+p.quicken+'</b></i>');
    if(!items.length)return '';
    return '<button class="dl-sup" data-dl="log" aria-label="查看支援与星灵">'+items.join('')+'</button>';
  }
  function logHtml(){
    var h='<div class="dl-top"><button class="dl-ib" data-dl="subback">‹ 返回</button><b class="dl-title">战局记录</b><button class="dl-ib" data-dl="help">规则</button></div><div class="dl-help">';
    S.sides.forEach(function(p){
      h+='<h3>'+esc(p.name)+' · 牌库 '+p.deck.length+' · 弃牌 '+p.discard.length+'</h3>';
      if(p.echo)h+='<p>'+glyph(p.echo.el)+'星灵 ×'+p.echo.uses+' · '+D.ECHO_TEXT[D.ECHO[p.echo.el]]+'</p>';
      if(p.seed)h+='<p>草原核 · 下一次火或雷伤害 +2</p>';
      if(p.quicken)h+='<p>激化 ×'+p.quicken+' · 雷或草伤害 +1</p>';
      p.chars.forEach(function(c){
        h+='<p>'+esc(c.name)+' · '+c.hp+' 生命 · '+c.energy+' 能量'+(c.equip?' · '+esc(nameOf(c.equip.key)+' '+ruleOf(c.equip.key)):'')+'</p>';
      });
      p.supports.forEach(function(s){h+='<p>'+esc(nameOf(s.key)+' ×'+s.hp+' · '+ruleOf(s.key))+'</p>';});
    });
    return h+'<h3>最近行动</h3>'+S.log.slice().reverse().map(function(t){return '<p>'+esc(t)+'</p>';}).join('')+'</div>';
  }
  function actsHtml(){
    var p=S.sides[0],ch=p.chars[p.active];
    if(pendingOf(S,0))return '<div class="dl-wait">选择存活的替补接战 · 不消耗骰子</div>';
    if(S.phase==='reroll'){
      var n=Object.keys(marks).length;
      return '<div class="dl-acts">'+
        '<button class="dl-act" data-dl="suggest"'+(!p.rerolls||!rerollChoices(p).length?' disabled':'')+'><b>推荐选骰</b><small>保留'+glyph(ch.el)+'和万能</small></button>'+
        '<button class="dl-act" data-dl="reroll"'+(!p.rerolls||!n?' disabled':'')+'><b>重掷 '+n+' 颗</b><small>剩余 '+p.rerolls+' 次</small></button>'+
        '<button class="dl-act dl-main" data-dl="keep"><b>'+(n?'跳过重掷':'确认骰子')+'</b><small>进入行动</small></button></div>';
    }
    if(!myTurn())return '<div class="dl-wait">'+(S.over?'本局已结束':'对手正在行动…')+'</div>';
    var h=ch.skills.map(function(sk,i){
      var a={type:'act',t:sk.t},c=costOf(S,p,a),f=forecast(S,p,a);
      var blocked=ch.frozen?'冻结':i===2&&ch.energy<B.ENERGY_MAX?'能量 '+ch.energy+'/'+B.ENERGY_MAX:!canPay(p,c)?(p.dice.length-p.locks.length<c.total?'骰子不足':'缺'+glyph(ch.el)+'骰'):'';
      var preview=blocked?'disabled':'data-spend="'+paymentIndices(p,c).join(',')+'" data-loss="'+f.loss+'"';
      return '<button class="dl-act" data-dl="act" data-t="'+sk.t+'" style="--el:'+cssOf(i===0?f.el:ch.el)+'" '+preview+
        ' aria-label="'+['普通攻击','元素战技','元素爆发'][i]+' '+esc(sk.name)+' '+c.el+glyph(ch.el)+'和'+c.any+'任意骰">'+
        '<i class="dl-sigil">'+icon(i===0?'phys':i===1?ch.el:'burst')+'</i>'+
        '<em>'+c.el+glyph(ch.el)+'+'+c.any+'</em><b>'+esc(sk.name)+'</b><small>'+
        (blocked||((f.rx?f.rx.name:f.shatter?'破冰':f.seed?'草原核':f.quicken?'激化':['普攻','战技','爆发'][i])+' −'+f.loss))+'</small></button>';
    }).join('');
    return '<div class="dl-acts">'+h+'<button class="dl-act" data-dl="end"><i class="dl-sigil">'+icon('end')+'</i><b>结束回合</b><small>'+(S.nextFirst===1?'对手已结束':'抢先手')+'</small></button></div>';
  }
  function kindName(k){return {support:'支援',equip:'装备',event:'事件'}[D.CARDS[k].kind];}
  function printedCard(k,cost){
    return w.DuelBoard.art(k)+'<span><b>'+cost+'</b>'+kindName(k)+'</span><strong>'+esc(nameOf(k))+'</strong>';
  }
  function handHtml(p){
    var h=p.hand.map(function(k){
      var c=D.CARDS[k],cost=costOf(S,p,{type:'card',key:k});
      return '<button class="dl-card '+c.kind+'" data-dl="card" data-k="'+esc(k)+'" data-ready="'+canPay(p,cost)+'" '+(!myTurn()?'disabled':'')+'>'+
        printedCard(k,cost.total)+'</button>';
    }).join('');
    return '<div class="dl-hand" style="--count:'+Math.max(5,p.hand.length)+'">'+(h||'<span>暂无手牌</span>')+'</div>';
  }
  function inspectHtml(){
    var p=S.sides[sub.side],ch=p.chars[sub.index],m=modelMap()[ch.key];
    return '<div class="dl-shade"><section class="dl-sheet dl-inspect" style="--el:'+cssOf(ch.el)+'">'+
      '<div class="dl-caption"><strong>'+esc(ch.name)+'</strong><button class="dl-ib" data-dl="subback">关闭</button></div>'+
      '<div class="dl-profile">'+face(ch)+'<div>'+emblem(ch.el)+'<b>'+esc((m&&m.title)||ch.creator)+'</b>'+
      '<p>生命 '+ch.hp+' / '+ch.maxHp+'　能量 '+ch.energy+' / 3</p>'+
      (ch.talent?'<p>每轮首次战技，'+D.TALENTS[ch.talent]+'。'+(ch.usedRound===S.round?'本轮已触发。':'')+'</p>':'')+
      (ch.equip?'<p>'+esc(nameOf(ch.equip.key))+' · '+esc(ruleOf(ch.equip.key))+'</p>':'')+'</div></div>'+
      ch.skills.map(function(sk,i){
        return '<div class="dl-skill-info">'+icon(i===0?'phys':i===1?ch.el:'burst')+'<b>'+esc(sk.name)+'</b><span>'+
          ['普攻','战技','爆发'][i]+' · '+sk.dmg+' 点'+EL[sk.el].name+'伤害</span></div>';
      }).join('')+'<p>爆发追加效果　'+D.BURST_FX[ch.el].text+'</p></section></div>';
  }
  function cardHtml(){
    var k=sub.key,p=S.sides[0],c=costOf(S,p,{type:'card',key:k}),can=canPay(p,c);
    var replace=D.CARDS[k].kind==='support'&&p.supports.length>=B.SUPPORT_MAX?p.supports[0]:D.CARDS[k].kind==='equip'?p.chars[p.active].equip:null;
    return '<div class="dl-shade"><section class="dl-sheet">'+w.DuelBoard.art(k)+'<div class="dl-caption"><strong>'+esc(nameOf(k))+'</strong>'+
      '<button class="dl-ib" data-dl="subback">取消</button></div><p>'+kindName(k)+' · '+esc(sourceOf(k))+'</p><p>'+esc(ruleOf(k))+'</p>'+
      (replace?'<p>将替换「'+esc(nameOf(replace.key))+'」</p>':'')+
      '<button class="dl-btn dl-main" data-dl="play" '+(can?'':'disabled')+'>'+(can?'打出':'可用骰不足')+' · '+c.total+' 骰</button>'+
      '<h3>或弃掉此牌，点选一颗骰子调为'+glyph(p.chars[p.active].el)+'骰</h3>'+
      (p.dice.some(function(_,i){return canTune(p,i);})?diceHtml(p,true):'<p>没有可调色的骰子</p>')+'</section></div>';
  }
  function resultHtml(){
    if(online)return roomResult();
    var win=S.winner===0,draw=S.winner<0;
    if(S.trial)return trialResultHtml();
    if(S.practice)return '<div class="dl-result"><b>练习完成</b>'+headshots(S.sides[0].chars)+
      '<span>蒸发 · 蓄能 · 爆发</span><span>正式对局和战绩已保留</span>'+
      '<span class="dl-result-btns"><button class="dl-btn" data-dl="practice">再练一次</button>'+
      '<button class="dl-btn dl-main" data-dl="menu">返回编队</button></span></div>';
    return '<div class="dl-result"><b>'+(draw?'平局':win?'胜利':'落败')+'</b>'+headshots(S.sides[0].chars)+
      '<span>第 '+S.round+' 回合　反应 '+(S.reactions||0)+' 次　爆发 '+(S.bursts||0)+' 次</span>'+
      '<span>剩余生命　我方 '+totalHp(S.sides[0])+'　对手 '+totalHp(S.sides[1])+'</span>'+
      '<span class="dl-result-btns"><button class="dl-btn" data-dl="rewards">奖励</button><button class="dl-btn dl-main" data-dl="again">再来一局</button>'+
      '<button class="dl-btn" data-dl="menu">返回编队</button></span></div>';
  }
  // 引导只读合法行动和公开信息，提示可执行的下一步，不替玩家落子。
  var coaching=true;
  try{coaching=w.localStorage.getItem('duel.coach')!=='off';}catch(e){}
  function coachButton(){
    return '<button class="dl-ib dl-coach-switch" data-dl="coach" aria-pressed="'+coaching+'">'+
      (coaching?'指引开':'指引关')+'</button>';
  }
  // 两回合残局练习复用正常支付、天赋、伤害和先手结算。单独的内存状态不写入战绩。
  function practice(){
    function roster(names){
      return names.map(function(id){return D.CAST.find(function(m){return m.portrait===id;});});
    }
    S=newGame({team0:roster(['gpt','deepseek','gemini']),team1:roster(['claude','kimi','llama']),
      seed:86,first:0,deck0:preset(0),deck1:preset(2),name1:'练习对手',mode1:'guard'});
    var me=S.sides[0],op=S.sides[1];
    S.practice=true;marks={};
    me.hand=['mcp-memory','sk-codeinterp','sk-websearch','sk-filesystem','sk-git'];
    me.deck=preset(0);
    me.hand.forEach(function(k){me.deck.splice(me.deck.indexOf(k),1);});
    op.chars.slice(1).forEach(function(c){c.dead=true;c.hp=0;});
    op.chars[0].aura='hydro';
    op.dice=['cryo','cryo','cryo','hydro'];
    S.aiRolled=true;
    me.dice=['pyro','omni','anemo','geo','pyro','hydro','dendro','electro'];
    log(S,'连招教学 · 对手最后一名角色已附着水元素');
    render();
    w.DuelBoard.roll(layer);
  }
  function practiceMove(){
    if(S.phase==='reroll')return ['[data-dl=keep]','确认骰子',S.round===1?'第一关 · 红色火骰支付战技，万能骰可以补足缺口':'能量保留到新回合，确认骰子后强化爆发'];
    if(!myTurn())return [null,'观察对手行动',S.sides[0].ended?'双方结束后结算星灵':'战技会交出行动权'];
    var p=S.sides[0],me=p.chars[0];
    if(S.round===1){
      if(!me.equip)return ['[data-k=mcp-memory]','打出「能量记忆」','装备后出招多攒 1 能量'];
      if(!me.energy)return ['[data-t=skill]','轻点「炽羽」','消耗 '+costOf(S,p,{type:'act',t:'skill'}).total+' 颗骰子，蒸发伤害 +2'];
      return ['[data-dl=end]','命中！已蓄满 3 点能量','结束回合抢先手'];
    }
    if(!p.mods.atkBonus)return ['[data-k=sk-codeinterp]','打出「强力编译」','下一次攻击伤害 +2'];
    return ['[data-t=burst]','释放「白焰龙息」','消耗 3 能量，造成 6 伤害'];
  }
  function lesson(){
    var step=practiceMove(),roll=layer.querySelector('.dl-roll p'),box=layer.querySelector('.dl-guide span');
    if(roll)roll.textContent=step[2];
    if(box){
      box.className='dl-advice';box.setAttribute('role','status');
      box.innerHTML='<strong>'+step[1]+'</strong>'+step[2];
    }
    layer.querySelectorAll('.dl-console button,.dl-me .dl-ch').forEach(function(btn){
      if(btn.dataset.dl==='inspect')return;
      if(step[0]&&btn.matches(step[0]))btn.classList.add('dl-recommend');
      else btn.disabled=true;
    });
  }
  function practiceAI(){
    return S.sides[1].spent?{type:'end'}:{type:'act',t:'skill'};
  }
  // A local, replayable one-round trial with no official saves, rewards or records.
  function trial(){
    function byId(id){return D.CAST.find(function(m){return m.portrait===id;});}
    S=newGame({team0:[byId('llama'),byId('gpt'),byId('claude')],team1:[byId('grok'),byId('deepseek'),byId('kimi')],
      seed:108,first:0,deck0:preset(0),deck1:preset(0),name1:'试玩对手',mode1:'rush'});
    var me=S.sides[0],op=S.sides[1];
    S.trial=true;S.phase='action';S.turn=0;S.aiRolled=true;marks={};sub=null;
    me.chars[0].hp=4;me.chars[1].hp=7;me.chars[1].energy=2;me.chars[2].dead=true;me.chars[2].hp=0;
    me.dice=['geo','geo','pyro','hydro','electro','omni'];me.hand=['sk-shell','sk-shell'];
    op.chars[0].hp=5;op.chars[0].energy=3;op.dice=['electro','electro','electro','omni','omni'];op.hand=[];
    S.log=['Grok 已蓄满能量，下步爆发打 4 伤。'];
    render();w.DuelBoard.roll(layer);
  }
  function trialGuide(){
    var box=layer.querySelector('.dl-guide span'),p=S.sides[0],grok=S.sides[1].chars[0];
    if(!box)return;
    box.className='dl-advice';box.setAttribute('role','status');
    var h=pendingOf(S,0)?'前排倒下，点亮起的替补接战':grok.energy===B.ENERGY_MAX?'Grok 下步打 4 伤：两张终端冲击抢攻，或用战技上盾':'点「结束回合」查看取舍';
    box.textContent=h;
  }
  function trialAI(){
    var op=S.sides[1],ch=op.chars[op.active];
    if(ch.energy>=B.ENERGY_MAX&&canPay(op,costOf(S,op,{type:'act',t:'burst'})))return {type:'act',t:'burst'};
    return {type:'end'};
  }
  function trialResultHtml(){
    var p=S.sides[0],grok=S.sides[1].chars[0],llama=p.chars[0];
    var rush=grok.hp===1&&llama.dead,shield=grok.hp===3&&!llama.dead&&llama.hp===1;
    var title=rush?'抢攻换血':shield?'护盾稳守':'试玩结算';
    var line=rush?'抢攻压掉 Grok 4 血（仅剩 1 血） · Llama 倒下，GPT 免费接战'
      :shield?'Llama 靠 1 点护盾吸收伤害，剩余 1 血存活 · 对手仍留 3 血'
      :'Grok 剩余 '+grok.hp+' 血 · Llama 剩余 '+llama.hp+' 血';
    return '<div class="dl-result"><b>'+title+'</b>'+headshots(p.chars)+
      '<span>'+esc(line)+'</span><span>试玩不计战绩，正式对局与存档保持不变</span>'+
      '<span class="dl-result-btns"><button class="dl-btn dl-main" data-dl="trial">重试另一选项</button>'+
      '<button class="dl-btn" data-dl="menu">返回游戏入口</button></span></div>';
  }
  function nextHint(){
    var p=S.sides[0],ch=p.chars[p.active],o=S.sides[1],target=o.chars[o.active];
    if(pendingOf(S,0))return ['.dl-me [data-dl=switch]:enabled','点亮起的替补上场','本次换人不花骰子'];
    if(!myTurn())return [null,p.ended?'我方已结束本回合':'对手正在行动',p.ended?'对手结束后进入下一轮':'留意上排出战角色'];
    var choices=legal(S,p);
    function has(t){return choices.some(function(a){return a.t===t;});}
    var action=has('burst')?'burst':has('skill')?'skill':has('atk')?'atk':'';
    if(action){
      var f=forecast(S,p,{type:'act',t:action}),sk=f.sk;
      var line=action==='burst'?'能量已满，释放爆发':f.rx?'触发'+f.rx.name+'，预计造成 '+f.loss+' 伤害':
        ch.energy===2?'命中后蓄满能量':'长按预览，轻点出招';
      if(f.loss===target.hp)line='可击倒对方出战角色';
      return ['[data-t="'+action+'"]',sk.name+' · 消耗 '+costOf(S,p,{type:'act',t:action}).total+' 骰',line];
    }
    if(p.locks.length)return ['.dl-die.mark','有 '+p.locks.length+' 颗骰子已锁定','再次点选可解锁支付'];
    var change=choices.some(function(a){return a.type==='switch';});
    if(ch.frozen&&change)return ['.dl-me [data-dl=switch]:enabled','出战角色被冻结','点另一张角色牌换人'];
    if(!ch.frozen&&p.hand.length&&p.dice.length>=costOf(S,p,{type:'act',t:'atk'}).total&&p.dice.some(function(_,i){return canTune(p,i);}))
      return ['.dl-hand .dl-card','缺'+glyph(ch.el)+'骰，点手牌调色','弃一张牌可改一颗骰子'];
    if(choices.some(function(a){return a.type==='card';}))
      return ['.dl-card[data-ready=true]','还有手牌可用','拖到桌上，不交出行动权'];
    if(change&&target.aura&&p.dice.length>1)return ['.dl-me [data-dl=switch]:enabled','对手附着了'+glyph(target.aura)+'元素','换人准备元素反应'];
    return ['[data-dl=end]','点左侧结束回合',o.ended?'双方结束后结算星灵':'先结束，下回合先手'];
  }
  function guide(){
    if(!S||S.over||sub)return;
    if(S.practice){lesson();return;}
    if(S.trial){trialGuide();return;}
    if(!coaching)return;
    function mark(sel){
      if(sel)layer.querySelectorAll(sel).forEach(function(n){n.classList.add('dl-recommend');});
    }
    if(S.phase==='opening'){
      mark('[data-dl=begin]');
      return;
    }
    if(S.phase==='reroll'&&layer.querySelector('.dl-roll')){
      var n=Object.keys(marks).length;
      mark(n?'[data-dl=reroll]':layer.querySelector('[data-dl=suggest]:enabled')?'[data-dl=suggest]':'[data-dl=keep]');
      return;
    }
    var box=layer.querySelector('.dl-guide span');
    if(!box||box.querySelector('button'))return;
    var hint=nextHint();mark(hint[0]);
    box.className='dl-advice';box.setAttribute('role','status');
    box.innerHTML='<strong>'+esc(hint[1])+'</strong>'+esc(hint[2]);
  }
  function header(title,view,target){
    if(online&&!S.over)title+='<small class="rm-room">房间 '+online.snap.room+'</small>'+
      '<button class="dl-ib rm-clock" data-rm="menu" aria-label="排位菜单">对局</button>';
    return '<div class="dl-top"><button class="dl-ib" aria-label="返回" data-dl="back">'+icon('back')+'</button><b class="dl-title">'+title+'</b>'+
      (S&&!sub&&!S.over?(S.practice?'<b class="dl-drill">连招教学</b>':S.trial?'<b class="dl-drill">一回合试玩</b><button class="dl-ib" data-dl="trial">重开</button>':coachButton())+'<button class="dl-ib" data-dl="sound" aria-label="游戏音效">'+icon(w.DuelStage.audioSetting()?'sound':'mute')+'</button>':'')+
      (view?'<button class="dl-ib" data-dl="view"></button>':'')+
      (target?'<button class="dl-ib" data-dl="subback">取消</button>':'<button class="dl-ib" data-dl="help">规则</button>')+'</div>';
  }
  function rail(p){
    var ch=p.chars[p.active];
    return '<div class="dl-rail '+(p.idx?'dl-north':'dl-south')+'">'+
      '<button class="dl-captain" data-dl="inspect" data-side="'+p.idx+'" data-i="'+p.active+'">'+
        headshots([ch])+'<span><b>'+(p.ended?(p.idx?'对手已结束':'我方已结束'):esc(p.name)+(S.first===p.idx&&!p.idx?' · 先手':''))+'</b>'+
        '<small>'+icon('deck')+p.hand.length+'　'+(p.idx?icon('dice')+p.dice.length:'牌库 '+p.deck.length)+'</small></span></button>'+
      supHtml(p)+'</div>';
  }
  function playHtml(){
    var p=S.sides[0],o=S.sides[1],ch=p.chars[p.active],roll=S.phase==='reroll'&&!pendingOf(S,0)&&!S.over;
    var state=S.over?'对局结束':pendingOf(S,0)?'替补接战':roll?'投骰阶段':myTurn()?'我方行动':'对手行动';
    var tip=!myTurn()?(p.ended?'我方已结束':'等待行动'):(p.locks.length?'已锁定 '+p.locks.length+' 颗 · 再点解锁':
      '长按预览 · 换人 '+costOf(S,p,{type:'switch'}).total+' 骰');
    if(pendingOf(S,0))tip=S.pending[0].death?'出战角色倒下':'被击退';
    if(ch.frozen&&myTurn())tip='冻结中，可出牌或换人';
    var extra=myTurn()&&p.rerollAll&&p.dice.length?'<button data-dl="all">全部重掷 ×'+p.rerollAll+'</button>':'';
    var bonuses=[];
    if(p.mods.atkBonus)bonuses.push('伤害 +'+p.mods.atkBonus);
    if(p.mods.discount)bonuses.push('费用 −'+p.mods.discount);
    if(p.tax)bonuses.push('费用 +'+p.tax);
    if(p.mods.freeSwitch)bonuses.push('免费换人');
    if(bonuses.length&&myTurn()&&!p.locks.length)tip=bonuses.join(' · ');
    var target=sub&&sub.kind==='target';
    var h=header('第 '+S.round+' 回合　'+(target?'选择目标':state),true,target)+w.DuelBoard.backs(o.hand.length)+
      '<div class="dl-table'+(target?' targeting':'')+'">'+rail(o)+
        '<div class="dl-scene"><div class="dl-world">'+
          '<div class="dl-opp">'+row(o)+'</div><div class="dl-me">'+row(p)+'</div></div>'+
          '<div class="dl-mid"><button class="dl-record" aria-label="查看战报" data-dl="log" '+(target?'disabled':'')+'><span aria-live="polite">'+
            esc(target?'点击对手的角色牌':S.log[S.log.length-1])+'</span><b>'+icon('log')+'</b></button>'+
          '</div></div>'+rail(p)+'</div>';
    if(target)h+=targetHtml();
    else if(roll)h+='<div class="dl-console dl-roll"><section><h2>投掷元素骰</h2><p>'+
      (coaching?(Object.keys(marks).length?'已选 '+Object.keys(marks).length+' 颗，点「重掷」替换，其他保留':p.rerolls&&rerollChoices(p).length?'点「推荐选骰」选出杂色骰，也可自己点选':'点「确认骰子」进入行动，万能骰可代替任何元素'):(p.rerolls?'点选需要重掷的骰子':'重掷完成，确认后开始行动'))+'</p>'+
      diceHtml(p,false)+'<div class="dl-roll-lead">'+headshots([ch])+esc(ch.name)+'　优先保留 '+emblem(ch.el)+emblem('omni')+
      '</div>'+actsHtml()+'</section></div>';
    else h+='<div class="dl-console"><div class="dl-guide"><button data-dl="inspect" data-side="0" data-i="'+p.active+'">'+
      icon('eye')+esc(ch.name)+'</button><b>'+icon(ch.el)+p.dice.length+' 骰</b><span>'+ (extra||tip)+'</span></div>'+
      diceHtml(p,false)+actsHtml()+handHtml(p)+'</div>';
    if(S.over)h+=resultHtml();
    return h;
  }
  function openingHtml(){
    var p=S.sides[0],first=S.sides[S.first],ch=p.chars[p.active],key=p.hand[S.peek||0];
    return header('起手准备 · '+esc(first.name)+'先手')+
      '<div class="dl-opening"><div class="dl-caption"><strong>选择首发</strong><span>对手</span>'+headshots(S.sides[1].chars)+'</div>'+row(p)+
      '<p class="dl-trait"><b>'+esc(ch.skills[1].name)+'</b>　'+(ch.talent?'每轮首次战技，'+D.TALENTS[ch.talent]:esc(D.BURST_FX[ch.el].text))+'</p>'+
      '<div class="dl-caption"><strong>起手牌</strong><span>点选换牌，再点取消</span></div><div class="dl-draw">'+
      p.hand.map(function(k,i){
        return '<button class="dl-card '+D.CARDS[k].kind+'" data-dl="swap" data-i="'+i+'" aria-pressed="'+!!marks[i]+'">'+
          printedCard(k,D.CARDS[k].cost)+'</button>';
      }).join('')+'</div><div class="dl-card-note"><b>'+esc(nameOf(key))+'</b>　'+esc(ruleOf(key))+'</div></div>'+
      '<div class="dl-bottom">'+(coaching?'<span class="dl-instruct">先选出战角色</span>':'')+'<button class="dl-btn dl-main" data-dl="begin">'+icon('dice')+
      (Object.keys(marks).length?'替换 '+Object.keys(marks).length+' 张并投骰':'保留全部并投骰')+'</button>'+(coaching?'<span class="dl-instruct">点右侧想换掉的牌</span>':'')+'</div>';
  }
  function deckName(arr){
    var sorted=arr.slice().sort().join(',');
    for(var i=0;i<D.PRESETS.length;i++)if(preset(i).sort().join(',')===sorted)return D.PRESETS[i].name;
    return '自组牌库';
  }
  function deckHtml(){
    var cards=sub.deck,len=cards.length,name=deckName(cards);
    return '<div class="dl-top"><button class="dl-ib" data-dl="subback">‹ 取消</button><b class="dl-title">编辑牌组 · '+len+' / '+B.DECK+'</b>'+
      '<button class="dl-ib" data-dl="clearDeck">清空</button></div><div class="dl-presets">'+
      D.PRESETS.map(function(p,i){return '<button data-dl="preset" data-i="'+i+'" aria-pressed="'+(p.name===name)+'">'+p.name+'<small>'+p.text+'</small></button>';}).join('')+
      '</div><div class="dl-chips">'+['全部','事件','支援','装备','已选'].map(function(v){
        return '<button class="dl-chip'+(sub.filter===v?' on':'')+'" data-dl="filter" data-filter="'+v+'">'+v+'</button>';
      }).join('')+'</div><div class="dl-deck">'+
      D.CARD_KEYS.map(function(k){
        var n=cards.filter(function(a){return a===k;}).length;
        if(sub.filter!=='全部'&&(sub.filter==='已选'?!n:kindName(k)!==sub.filter))return '';
        return '<div class="dl-library">'+w.DuelBoard.art(k)+'<span><b>'+esc(nameOf(k))+' · '+D.CARDS[k].cost+' 骰</b><small>'+esc(ruleOf(k))+'</small></span>'+
          '<button data-dl="minus" aria-label="移除 '+esc(nameOf(k))+'" data-k="'+k+'" '+(!n?'disabled':'')+'>−</button><strong>'+n+'</strong>'+
          '<button data-dl="plus" aria-label="添加 '+esc(nameOf(k))+'" data-k="'+k+'" '+(n>=2||len>=B.DECK?'disabled':'')+'>＋</button></div>';
      }).join('')+'</div><div class="dl-bottom"><button class="dl-btn dl-main" data-dl="saveDeck" '+(validDeck(cards)?'':'disabled')+'>'+
      (len===B.DECK?'保存 · '+name:'还需 '+(B.DECK-len)+' 张 · 同名最多两张')+'</button></div>';
  }
  function fillTeam(random){
    var map=modelMap(),used={},options=random?shuffle(D.CAST.slice(),Math.random):[D.CAST[3],D.CAST[0],D.CAST[4]].concat(D.CAST);
    sel.forEach(function(k){if(map[k])used[D.elOf(map[k])]=true;});
    sel=sel.map(function(k){
      if(map[k])return k;
      var m=options.find(function(c){return !used[c.element];});
      used[m.element]=true;
      return m.key;
    });
  }
  function menuHtml(){
    fillTeam();
    var team=teamFromSel(),enemy=D.RIVALS[rival],on=w.DuelStage.audioSetting();
    return '<div class="dl-home"><div class="dl-top"><button class="dl-ib" data-dl="back" aria-label="返回">'+icon('back')+'</button>'+
      '<button class="dl-ib dl-practice" data-dl="practice">'+icon('omni')+'第一关 · 连招</button>'+
      '<button class="dl-ib dl-practice dl-trial-entry" data-dl="trial">'+icon('shield')+'一回合试玩</button>'+
      '<button class="dl-ib" data-dl="sound" aria-label="'+(on?'关闭':'开启')+'游戏音效">'+icon(on?'sound':'mute')+'</button>'+
      '<button class="dl-ib" data-dl="rewards">'+icon('trophy')+'奖励</button><button class="dl-ib" data-dl="help">规则</button></div>'+
      '<div class="dl-menu"><div class="dl-banner"><h1>模型对决</h1><p>'+stat.win+' 胜　'+stat.lose+' 负　'+stat.draw+' 平</p></div>'+
      '<div class="dl-team">'+team.map(function(m,i){
        var el=D.elOf(m);
        return '<button class="dl-slot" data-dl="slot" data-i="'+i+'" aria-label="更换'+esc(m.name)+'" style="--el:'+cssOf(el)+'">'+face(m)+emblem(el)+
          '<span class="dl-slot-tx"><b>'+esc(m.name)+'</b><small>'+esc(D.skillsOf(m)[2].name)+'</small></span>'+
          '<i>'+icon('swap')+'</i></button>';
      }).join('')+'</div>'+
      '<div class="dl-caption"><span>点角色牌换人</span><button data-dl="rand">'+icon('swap')+'随机编队</button></div>'+
      '<div class="dl-match">'+
      '<button class="dl-deck-link" data-dl="deck"><i>'+icon('deck')+'</i><span>牌组<b>'+deckName(deck)+'</b></span>'+
        '<small>'+deck.length+' 张</small>'+icon('next')+'</button>'+
      '<button class="dl-deck-link" data-dl="rivals"><i>'+icon('burst')+'</i><span>对手<b>'+enemy.name+'</b></span>'+
        headshots(enemy.team.map(function(i){return D.CAST[i];}))+icon('next')+'</button></div>'+
      '<div class="dl-menu-btns"><button class="dl-btn dl-main" data-dl="'+(saved?'resume':'start')+'">'+
      (saved?(saved.S.phase==='opening'?'继续选择起手牌':'继续第 '+saved.S.round+' 回合'):'开始对战')+'</button>'+
      '<button class="dl-btn" data-dl="friends" aria-haspopup="dialog">好友排位</button></div>'+
      (saved?'<p class="dl-stat"><button data-dl="start">另开新局</button>会替换当前对局</p>':'')+'</div></div>';
  }
  function rivalsHtml(){
    return header('选择对手')+'<div class="dl-rivals">'+D.RIVALS.map(function(r,i){
      return '<button class="dl-rival" data-dl="rival" aria-pressed="'+(rival===i)+'" data-i="'+i+'">'+
        headshots(r.team.map(function(k){return D.CAST[k];}))+'<span><b>'+r.name+'</b><small>'+r.tip+'</small></span>'+icon('next')+'</button>';
    }).join('')+'</div>';
  }
  function pickHtml(){
    var f=sub.rar||'ALL',all=sub.all;
    var P=all?pool().filter(function(m){return !m.portrait;}):D.CAST;
    if(all)P.sort(function(a,b){
      var tier=w.GAME_SKILL?w.GAME_SKILL.TIER:{};
      return (tier[b.rarity]||1)-(tier[a.rarity]||1)||String(a.name).localeCompare(String(b.name));
    });
    var list=P.filter(function(m){
      return (sel.indexOf(m.key)<0||sel[sub.slot]===m.key)&&(!all||f==='ALL'||(m.rarity||'R')===f)&&(!sub.el||D.elOf(m)===sub.el);
    });
    var h='<div class="dl-top"><button class="dl-ib" data-dl="subback">‹ 返回</button>'+
      '<b class="dl-title">选择角色</b><button class="dl-ib" data-dl="roster">'+(all?'图鉴角色':'模型库')+'</button></div>';
    if(all)h+='<div class="dl-chips">'+['ALL','UR','SSR','SR','R'].map(function(r){
      return '<button class="dl-chip'+(f===r?' on':'')+'" data-dl="chip" data-r="'+r+'">'+(r==='ALL'?'全部':r)+'</button>';
    }).join('')+'</div>';
    h+='<div class="dl-elements">'+D.ELEMENTS.map(function(k){
      return '<button data-dl="element" data-el="'+k+'" style="--el:'+cssOf(k)+'" aria-pressed="'+(sub.el===k)+'">'+icon(k)+glyph(k)+'</button>';
    }).join('')+'</div><div class="dl-pick">';
    list.forEach(function(m){
      var el=D.elOf(m);
      h+='<button class="dl-pk" data-dl="pick" data-key="'+esc(m.key)+'" style="--el:'+cssOf(el)+'" aria-pressed="'+(sel[sub.slot]===m.key)+'">'+
        '<span class="dl-pk-art">'+face(m,true)+emblem(el)+'</span><b>'+esc(m.name)+'</b><small>'+
        esc(m.talent?D.TALENTS[m.talent]:(m.rarity||'R')+' · '+D.skillsOf(m)[2].name)+'</small></button>';
    });
    if(!list.length)h+='<p class="dl-none">没有可换的角色，再点一次元素可取消筛选。</p>';
    return h+'</div><div class="dl-hint">'+(all?'模型库沿用各模型的能力域技能':'每轮首次战技触发牌面天赋，点选加入阵容')+'</div>';
  }
  function targetHtml() {
    return '<div class="dl-target-info">'+w.DuelBoard.art(sub.key)+'<div><strong>'+esc(nameOf(sub.key))+
      '</strong><p>'+esc(ruleOf(sub.key))+'</p></div></div>';
  }
  function helpHtml(){
    return '<div class="dl-top"><button class="dl-ib" data-dl="subback">‹ 返回</button><b class="dl-title">对决手册</b></div>'+
      '<div class="dl-help"><h3>击倒对手的三名角色</h3><p>三名角色配 30 张行动牌，同名最多两张。点角色选首发，点选要更换的起手牌，确认后一次替换。之后每轮摸两张，手牌上限 10 张。</p>'+
      '<h3>投骰与出招</h3><p>每轮掷 8 颗骰，可挑选重掷。万能骰能代替任意元素。技能上方的“2火+2”代表两颗火骰和两颗任意骰。点骰锁定，下一次付费时会保留它。长按技能预览扣血和花费，松开取消，轻点出招。</p>'+
      '<p>普攻和战技各积攒 1 能量，攒满 3 点可用爆发。每名图鉴角色每轮第一次使用战技会触发天赋。点自己角色名或对方角色牌查看详情。</p>'+
      '<h3>行动权</h3><p>攻击、换人后对手行动。换人通常花 1 骰，倒下或击退后免费。打牌和调骰可以连续进行。先结束的一方下轮先手，另一方可继续行动。</p>'+
      '<h3>手牌与支援</h3><p>点手牌或轻轻上拉可查看效果。拖到场上松开直接打出，定点绘制需对准目标。也可以从详情里弃牌，把一颗杂色骰调为出战元素。能同时放 4 张支援，每轮开始耐久减一。每人一件装备，新装备顶替旧装备。</p>'+
      '<h3>元素反应</h3><p>战技和爆发命中会附着元素，风、岩除外。用另一种元素命中已附着的角色可触发反应。</p>'+
      [['pyro','hydro','蒸发 +2'],['pyro','cryo','融化 +2'],['pyro','electro','超载 +2，击退'],['cryo','electro','超导 +1，穿透所有替补 1 点'],['hydro','electro','感电 +1，穿透所有替补 1 点'],['cryo','hydro','冻结 +1，本轮无法出招，火或物理攻击破冰 +2'],['pyro','dendro','燃烧 +1，之后两轮开始时各受 1 点伤害'],['hydro','dendro','绽放 +1，下次火或雷伤害 +2'],['dendro','electro','激化 +1，之后两次草或雷伤害 +1']].map(function(r){
        return '<div class="dl-pair">'+emblem(r[0])+emblem(r[1])+'<span>'+r[2]+'</span></div>';
      }).join('')+'<p>对火、水、冰、雷使用风可扩散 +1，各替补再受 1 点对应元素伤害，可连锁。使用岩可结晶 +1，自己获得 1 护盾。</p>'+
      '<h3>星灵</h3><p>反应唤醒攻击元素的星灵，替换已有星灵。先结束的一方先结算。连续两轮结束时，火、风、雷造成 1 伤害，水、草回复 1 生命，岩、冰加 1 护盾。</p>'+
      '<h3>立绘署名</h3><p>角色来自《AI大模型娘化形象图鉴》与 genderswapai.com。DeepSeek 原角色为上善无形，二创及其余动漫角色立绘为 ZipZipPipe，图鉴标注 CC BY-NC-SA 4.0。豆包全身形象为 GenderSwapAI 据官方头像补全的非官方设定。</p></div>';
  }

  function phaseOf() {
    if (sub) return 'sub';
    if (!S) return 'menu';
    if (S.over) return 'over';
    return S.phase;
  }
  var duelShadeNode = null, duelExtSync = false;
  function detachDuelShade() {
    var prevD = duelExtSync; duelExtSync = true;
    try { if (w.LayerStack) w.LayerStack.detachExternal('duel-shade'); } catch (e) {} finally { duelExtSync = prevD; }
    if (duelShadeNode && duelShadeNode.style) duelShadeNode.style.zIndex = '';
    duelShadeNode = null;
  }
  function syncDuelShade() {
    if (!w.LayerStack || typeof w.LayerStack.attachExternal !== 'function') return;
    var shade = (layer && opened) ? layer.querySelector('.dl-shade') : null;
    if (duelShadeNode && duelShadeNode !== shade) detachDuelShade();
    if (shade) {
      var need = duelShadeNode !== shade || !(w.LayerStack.hasExternal && w.LayerStack.hasExternal('duel-shade'));
      duelShadeNode = shade;
      if (need) {
        var prevA = duelExtSync; duelExtSync = true;
        try {
          w.LayerStack.attachExternal('duel-shade', shade, {
            kind: 'modal', selfMask: true,
            onBack: function () { if (sub) { sub = null; render(); } else { syncDuelShade(); } return true; },
            onClosed: function () {}
          });
        } catch (eD) {} finally { duelExtSync = prevA; }
      }
    } else if (duelShadeNode) {
      detachDuelShade();
    }
  }
  if (w.LayerStack && typeof w.LayerStack.onChange === 'function' && typeof w.LayerStack.hasExternal === 'function') {
    w.LayerStack.onChange(function () {
      if (duelExtSync || !duelShadeNode || w.LayerStack.hasExternal('duel-shade')) return;
      duelExtSync = true;
      try { sub = null; render(); } catch (eD2) {} finally { duelExtSync = false; }
    });
  }
  function render() {
    if (!layer) return;
    var prevPhase = lastPhase;
    var previous=S&&!sub&&S.fx.length?layer.querySelector('.dl-table'):null;
    var h;
    clearTimeout(aiTimer);
    if(sub&&(sub.kind==='card'||sub.kind==='inspect'))h='<div inert class="dl-under">'+playHtml()+'</div>'+(sub.kind==='card'?cardHtml():inspectHtml());
    else if(sub&&sub.kind==='target')h=playHtml();
    else if(sub)h=({pick:pickHtml,deck:deckHtml,log:logHtml,help:helpHtml,rivals:rivalsHtml})[sub.kind]();
    else if(!S)h=menuHtml();
    else h=S.phase==='opening'?openingHtml():playHtml();
    var hand=layer.querySelector('.dl-hand'),scroll=hand?hand.scrollLeft:0;
    var scroller=layer.querySelector('.dl-deck,.dl-opening'),offset=scroller?scroller.scrollTop:0;
    w.DuelStage.stop();
    layer.classList.remove('dl-resolving','dl-dealing');
    w.DuelBoard.unmount();
    layer.innerHTML=h;
    syncDuelShade();
    w.DuelBoard.mount(layer,function(key,to){
      if(!sub&&myTurn())playerAct({type:'card',key:key,to:to});
    });
    scroller=layer.querySelector('.dl-deck,.dl-opening');
    if(scroller)scroller.scrollTop=offset;
    hand = layer.querySelector('.dl-hand');
    if (hand) hand.scrollLeft = scroll;
    lastPhase = phaseOf();
    w.DuelStage.arrival(layer,lastPhase,prevPhase,S);
    if(sub&&S&&(S.practice||S.trial)&&sub.kind==='card'){
      layer.querySelectorAll('[data-dl=tune]').forEach(function(btn){btn.disabled=true;});
      layer.querySelector('.dl-sheet h3').textContent=S.trial?'试玩中请点「打出」，使用手牌后仍可继续行动。':'教学中请点「打出」，使用手牌后仍可出招。';
      var tuneBox=layer.querySelector('.dl-sheet .dl-dice, .dl-sheet h3 + p');
      if(tuneBox)tuneBox.remove();
    }
    if(online&&online.snap)online.ctl.clock();
    if(!S||sub)return;
    guide();
    if(lastPhase==='reroll'&&prevPhase==='opening')w.DuelBoard.deal(layer);
    var effects=S.fx.splice(0);
    var duration=w.DuelStage.animate(layer,effects,S,prevPhase,lastPhase,previous);
    if(!online&&!S.over&&S.phase==='action'&&S.turn===1&&!pendingOf(S,0)){
      // 一次展示一步，关闭页面或查看战报即暂停。读档时从同一个随机数位置继续。
      aiTimer=w.setTimeout(function(){
        if(online||!opened||sub||!S||S.turn!==1)return;
        afterStep(step(S,null,S.practice?practiceAI():S.trial?trialAI():aiAction(S,S.sides[1])));
      },w.matchMedia('(prefers-reduced-motion: reduce)').matches?85:Math.max(910,duration+80));
    }
  }

  function teamFromSel() {
    var map = modelMap(), out = [], i;
    for (i = 0; i < 3; i++) if (sel[i] && map[sel[i]]) out.push(map[sel[i]]);
    return out.length === 3 ? out : null;
  }
  function startGame() {
    var t = teamFromSel();
    var enemy=D.RIVALS[rival];
    S=newGame({team0:t,team1:enemy.team.map(function(i){return D.CAST[i];}),first:0,
      deck0:deck,deck1:preset(enemy.deck),mode1:enemy.style,name1:enemy.name,opening:true});
    marks={};
    saveGame();
    render();
  }
  function settle(){
    if (S && S.over && !S.practice && !S.trial && !S.tallied) {
      S.tallied = true;
      if (S.winner === 0) stat.win++; else if (S.winner === 1) stat.lose++; else stat.draw++;
      stat.reactions += S.reactions || 0;
      stat.bursts += S.bursts || 0;
      if (S.winner === 0 && alive(S.sides[0]) === 3) stat.flawless++;
      if (w.RewardCenter) w.RewardCenter.sync('duel');
      persist(null);          // P2-17：打完的局不留快照，胜负已经记进战绩
    }
  }
  function afterStep(r) {
    settle();
    if (S && S.phase === 'reroll' && !S.over && !S.aiRolled) { autoReroll(S,S.sides[1]);S.aiRolled=true; }
    if(S.practice&&S.phase==='reroll'&&S.round===2)S.sides[0].dice=['pyro','omni','anemo','geo','pyro','hydro','pyro','electro'];
    if (!S.over) saveGame();
    render();
    return r;
  }
  function playerAct(a) {
    if (!S || S.over || S.phase !== 'action') return;
    if (pendingOf(S, 0) || S.sides[0].ended) return;
    if(online&&myTurn())return roomAct(a);
    if(myTurn())afterStep(step(S,a,null));
  }

  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-dl]') : null;
    if (!t || t.disabled) return;
    var k = t.getAttribute('data-dl');
    if(k==='friends')return w.GameRoomPilotView.open('duel');
    if(k==='skip'){w.DuelSound.close();render();return;}
    if(k==='coach'){
      coaching=!coaching;
      try{w.localStorage.setItem('duel.coach',coaching?'on':'off');}catch(err){}
      w.DuelStage.sound('tap');render();return;
    }
    if(k==='sound'){w.DuelStage.audioSetting(true);w.DuelStage.sound(k);render();return;}
    if(!/^(act|play|end|switch|tune)$/.test(k))w.DuelStage.sound(k);
    if(k==='practice'){practice();return;}
    if(k==='trial'){trial();return;}
    if (k === 'view') { w.DuelBoard.toggle(layer); return; }
    if (k === 'rewards') { w.RewardCenter.openGame('duel'); return; }
    if (S && S.over && k !== 'again' && k !== 'menu' && k !== 'back') return;
    if (k === 'back') { handleBack(); return; }
    if (k === 'subback') { sub = null; render(); return; }
    if (sub && sub.kind==='target' && k!=='target') return;
    if (k === 'help') { sub = { kind: 'help' }; render(); return; }
    if(k==='rivals'){sub={kind:'rivals'};render();return;}
    if(k==='rival'){rival=+t.dataset.i;saveStat();sub=null;render();return;}
    if(k==='roster'){sub.all=!sub.all;sub.el='';render();return;}
    if(k==='inspect'){sub={kind:'inspect',side:+t.dataset.side,index:+t.dataset.i};render();return;}
    if(k==='deck'){sub={kind:'deck',deck:deck.slice(),filter:'全部'};render();return;}
    if(k==='log'){sub={kind:'log'};render();return;}
    if(sub&&sub.kind==='deck'){
      var draft=sub.deck,id=t.dataset.k;
      if(k==='filter')sub.filter=t.dataset.filter;
      if(k==='preset'){sub.deck=preset(+t.dataset.i);sub.filter='已选';}
      if(k==='clearDeck'){sub.deck=[];sub.filter='全部';}
      if(k==='minus'&&draft.indexOf(id)>=0)draft.splice(draft.indexOf(id),1);
      if(k==='plus'&&draft.length<B.DECK&&draft.filter(function(v){return v===id;}).length<2)draft.push(id);
      if(k==='saveDeck'&&validDeck(draft)){deck=draft.slice();saveStat();sub=null;}
      render();
      if(k==='filter'||k==='preset'||k==='clearDeck')layer.querySelector('.dl-deck').scrollTop=0;
      return;
    }
    if (k === 'slot') { sub = { kind: 'pick', slot: +t.getAttribute('data-i'), rar: 'ALL' }; render(); return; }
    if (k === 'chip') { if (sub && sub.kind === 'pick') { sub.rar = t.getAttribute('data-r'); render(); } return; }
    if (k === 'element') { sub.el = sub.el === t.dataset.el ? '' : t.dataset.el; render(); return; }
    if (k === 'pick') {
      var key = t.getAttribute('data-key'), slot = sub ? sub.slot : 0;
      sel[slot] = key; saveStat(); sub = null; render(); return;
    }
    if (k === 'rand') {
      sel = [null, null, null]; fillTeam(true);
      saveStat(); render(); return;
    }
    if (k === 'resume') { resumeGame(); render(); return; }
    if (k === 'start') { startGame(); return; }
    if (k === 'again') { startGame(); return; }
    if (k === 'menu') { saveGame(); S = null; marks = {}; render(); return; }
    if (!S) return;
    var p=S.sides[0],idx0=+t.dataset.i;
    if(S.phase==='opening'){
      if(k==='lead')p.active=idx0;
      if(k==='swap'){
        S.peek=idx0;
        if(marks[idx0])delete marks[idx0];else marks[idx0]=1;
      }
      if(k==='begin'){delete S.peek;begin(S,p.active,marks);marks={};afterStep();return;}
      saveGame();render();return;
    }
    if(online){
      if(k==='lock')return roomAct({type:'lock',die:idx0});
      if(k==='reroll')return roomAct({type:'reroll'},Object.keys(marks).reduce(function(v,i){return v|(1<<i);},0));
      if(k==='keep'||k==='all')return roomAct({type:k});
      if(k==='switch'&&pendingOf(S,0))return roomAct({type:'switch',to:idx0});
    }
    if(k==='lock'&&myTurn()){
      var locked=p.locks.indexOf(idx0);
      if(locked<0)p.locks.push(idx0);else p.locks.splice(locked,1);
      saveGame();render();return;
    }
    if (k === 'suggest') {
      marks = {};
      rerollChoices(S.sides[0]).forEach(function (i) { marks[i] = 1; });
      saveGame();render(); return;
    }
    if (k === 'all') {
      var side = S.sides[0];
      if(!myTurn()||!side.rerollAll||!side.dice.length)return;
      side.rerollAll--;
      rollDice(S, side, side.dice.length);
      log(S, '我方使用额外机会，重新投掷所有剩余骰子');
      saveGame(); render(); w.DuelStage.roll(layer); return;
    }
    if (k === 'die') {
      if (S.phase !== 'reroll'||pendingOf(S,0)) return;
      var di = +t.getAttribute('data-i');
      if (marks[di]) delete marks[di]; else marks[di] = 1;
      saveGame();render(); return;
    }
    if (k === 'reroll') {
      if (S.phase !== 'reroll'||pendingOf(S,0)) return;
      var idx = Object.keys(marks).map(Number);
      if (!idx.length) return;
      if (reroll(S, S.sides[0], idx)) { marks = {}; saveGame(); render(); w.DuelStage.roll(layer,idx); }
      return;
    }
    if (k === 'keep') {
      if (S.phase !== 'reroll'||pendingOf(S,0)) return;
      marks = {};
      S.phase = 'action';
      S.turn=S.sides[S.first].ended?1-S.first:S.first;
      log(S,'行动阶段 · '+S.sides[S.turn].name+'先手');
      saveGame();
      render(); return;
    }
    if (k === 'end') { playerAct({ type: 'end' }); return; }
    if (k === 'act') { playerAct({ type: 'act', t: t.getAttribute('data-t') }); return; }
    if (k === 'switch') {
      var i2 = +t.getAttribute('data-i');
      if (i2 === S.sides[0].active || S.sides[0].chars[i2].dead) return;
      if (pendingOf(S, 0)) {
        var me = S.sides[0];
        if (doSwitch(S, me, i2, true)) { S.pending[0] = null; afterStep(replacements(S)); }
        return;
      }
      if (S.phase !== 'action' || S.sides[0].ended) return;
      var a = { type: 'switch', to: i2 };
      if (!canPay(S.sides[0], costOf(S, S.sides[0], a))) return;
      playerAct(a); return;
    }
    if(k==='card'&&myTurn()){
      sub={kind:'card',key:t.dataset.k};
      render();return;
    }
    if((k==='play'||k==='tune')&&sub&&sub.kind==='card'&&myTurn()){
      var ck=sub.key;
      sub=null;
      if(k==='tune'){playerAct({type:'tune',key:ck,die:idx0});return;}
      if(D.CARDS[ck].fx==='snipe'){sub={kind:'target',key:ck};render();return;}
      playerAct({type:'card',key:ck});return;
    }
    if (k === 'target') {
      var ti = +t.getAttribute('data-i'), ck2 = sub && sub.kind==='target' ? sub.key : null;
      if(!ck2||!S.sides[1].chars[ti]||S.sides[1].chars[ti].dead)return;
      sub = null;
      if (ck2) playerAct({ type: 'card', key: ck2, to: ti });
      return;
    }
  }

  function handleBack() {
    if (!opened) return false;
    if (online&&sub) { sub = null; render(); return true; }
    if (w.GameRoomPilotView && w.GameRoomPilotView.close()) return true;
    if (sub) { sub = null; render(); return true; }
    if (S) { saveGame(); S = null; marks = {}; render(); return true; }   // P2-17：回菜单也不丢这一局
    close();
    return true;
  }
  function displayGame(on){
    // WebView 在同一个 Activity 内转屏。系统拒绝转屏时，CSS 和拖动坐标使用同一横向坐标系。
    try{if(w.Native&&w.Native.duelDisplay)w.Native.duelDisplay(on);}catch(e){}
  }
  function open() {
    ensure();
    if (opened) return;
    clearTimers();            // P1-6：先把上一轮残留的定时器掐掉，别让它们回来抹掉本次的状态
    opened = true;
    lastPhase = '';           // t45：首屏不叠内容动效，层自己正在进场
    layer.hidden = false;
    doc.body.classList.add('duel-open');
    displayGame(true);
    w.DuelSound.prepare();
    if(w.GameSound)w.GameSound.sfx('enter');
    loadStat();
    if(!online){resumeGame();render();}
    later(function () { if (layer && opened) layer.classList.remove('out'); }, 20);
  }
  function resumeGame() {
    if (!S && saved) {
      var g = restoreGame(saved);
      if (g) {
        S = g;
        marks = (saved.marks && typeof saved.marks === 'object') ? JSON.parse(JSON.stringify(saved.marks)) : {};
        settle();               // 对手没走完的行动补完；分出胜负就记战绩
        if (S.phase === 'action') marks = {};
      } else { saved = null; persist(); }
    }
  }
  function close() {
    detachDuelShade();
    if (!opened) return;
    opened = false; sub = null;
    lastPhase = '';           // t45：关层后复位，下次开层首屏不叠内容动效
    saveGame();               // P2-17：关层前先把整局（回合 / 双方状态 / 战绩）写回存档
    S = null; marks = {};
    clearTimeout(aiTimer);
    w.DuelStage.stop();
    w.DuelSound.close();
    w.DuelBoard.unmount();
    layer.classList.add('out');
    doc.body.classList.remove('duel-open');
    displayGame(false);
    clearTimers();            // P1-6：open() 那个 20ms 的 remove('out') 必须跟着 close() 一起死
    later(function () { if (layer && !opened) { layer.hidden = true; layer.classList.remove('out'); } }, 200);
  }
  /** P2-22：按 DOM 可见性判断，不看布尔标记 —— 退场过渡里层还盖在底页上、还在拦点击，这时必须算开着。 */
  function isOpen() {
    if (!layer || layer.hidden) return false;
    var cs = null;
    try { cs = w.getComputedStyle ? w.getComputedStyle(layer) : null; } catch (e) { cs = null; }
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    // 进场首帧 opacity 还是 0，但 display 已经回来、层已经在拦点击 → 算开着；退场（.out）只看 opacity 有没有真的归 0。
    if (layer.classList.contains('out')) return cs ? parseFloat(cs.opacity) > 0 : true;
    return true;
  }

  if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', function () {
    if (doc.hidden && opened && S) saveGame();
  });
  if (w.BackDispatcher) w.BackDispatcher.register('duel', function () {
    return !!(opened && handleBack());
  }, 750);

  // Rotate the server seats into the normal board's orientation. The local
  // player is always south. Never synthesize the opponent's hand or deck.
  var online=null;
  function roomState(snap,live){
    var m=snap.match,seat=snap.seat,own=m.self;
    function side(i){return i<0?-1:i^seat;}
    function piece(key){
      var c=D.CARDS[key];
      return {key:key,fx:c.fx,n:c.n};
    }
    function player(i){
      var b=m.teams[side(i)];
      var chars=b.units.map(function(u){
        return Object.assign(buildChar(D.CAST[u.hero]),{
          hp:u.hp,maxHp:u.max,dead:u.hp<=0,energy:u.energy,shield:u.shield,aura:u.aura||null,
          burn:u.burn,frozen:u.frozen,usedRound:u.used,equip:u.equip?piece(u.equip):null
        });
      });
      var p=mkSide(i,chars,[],null,i?'@'+snap.peer:'我方');
      return Object.assign(p,{active:b.active,ended:b.ended,mods:b.mods,switchedFree:b.switchedFree,tax:b.tax,
        echo:b.echo,seed:b.bloom,quicken:b.quicken,deck:Array(b.deck),discard:Array(b.discard),
        supports:b.supports.map(function(t){return Object.assign(piece(t.key),{hp:t.hp});}),
        dice:i?Array(b.dice):own.dice,hand:i?Array(b.hand):own.hand,
        locks:i?[]:own.locks,rerolls:i?0:own.rerolls,rerollAll:i?0:own.all});
    }
    var fx=live&&(!snap.result||m.reason==='victory')?m.fx.map(function(ev){
      var a=Object.assign({},ev);
      if(a.fromSide!=null)a.fromSide=side(a.fromSide);
      if(a.toSide!=null)a.toSide=side(a.toSide);
      return a;
    }):[];
    var pending=[0,1].map(function(i){
      var n=m.pending[side(i)];
      return n&&side(i)===m.turn?{death:n===2}:null;
    });
    var recent=m.recent.map(function(t){return t.replace(/^(房主|客方)/,function(name){
      return (name==='客方')===!!seat?'我方':'对手';
    });});
    return {round:m.round,first:side(m.first),nextFirst:side(m.nextFirst),turn:side(m.turn),
      over:!!snap.result,winner:side(m.winner),sides:[player(0),player(1)],pending:pending,fx:fx,
      log:recent.length?recent:['排位赛 · '+snap.room+'　'+(m.first===seat?'我方':'对手')+'先手'],
      phase:m.stage==='reroll'&&(m.turn!==seat||pending[0])?'waiting':m.stage};
  }
  function roomAct(a,mask){
    var action=online.snap.match.actions.find(function(b){
      return b.kind===a.type&&b.t===a.t&&b.key===a.key&&b.to===a.to&&b.die===a.die;
    });
    if(a.type==='reroll'||a.type==='all')online.rolling=a.type==='all'?[]:Object.keys(marks).map(Number);
    online.ctl.send(action,mask);
  }
  function connectRoom(ctl){
    var already=opened,previous=S,priorMarks=marks,priorSub=sub;
    online={ctl:ctl};
    clearTimeout(aiTimer);
    S=sub=null;marks={};
    if(!already)open();
    return {root:layer,render:function(snap,live){
      online.snap=snap;
      S=roomState(snap,live);
      sub=null;marks={};
      render();
      if(online.rolling&&!S.over)w.DuelStage.roll(layer,online.rolling.length?online.rolling:undefined);
      else if(!live&&S.phase==='reroll'&&!S.over)w.DuelStage.roll(layer);
      online.rolling=null;
    },close:function(){
      clearTimeout(aiTimer);
      if(!already)close();
      S=previous;marks=priorMarks;sub=priorSub;
      online=null;lastPhase='';
      if(already)render();
    }};
  }
  function roomResult(){
    var result=online.ctl.score(online.snap);
    return '<div class="dl-result rm-finish"><b>'+result.title+'</b>'+headshots(S.sides[0].chars)+
      '<span>'+result.reason+' · 第 '+S.round+' 回合</span><strong>'+result.points+'</strong>'+
      '<button class="dl-btn dl-main" data-rm="exit">返回排位大厅</button></div>';
  }

  w.Duel = {
    connectRoom:connectRoom,
    open: open, close: close, isOpen: isOpen,
    handleBack: handleBack, state: function () { return S; },
    stats: function () {
      if (!statLoaded) loadStat();
      return Object.assign({}, stat);
    },
    newGame: newGame, step: step, sim: sim, aiAction: aiAction, autoReroll: autoReroll,
    legal: legal, costOf: costOf, canPay: canPay, pendingOf: pendingOf,
    reroll:reroll,rollDice:rollDice,canTune:canTune,
    replace:function(game,seat,to){
      if(!pendingOf(game,seat)||!doSwitch(game,game.sides[seat],to,true))return false;
      game.pending[seat]=null;
      return true;
    },
    resolveSwitch: function (ci) {
      if (online || !S || !pendingOf(S, 0)) return;
      if (ci!==S.sides[0].active && doSwitch(S, S.sides[0], ci, true)) { S.pending[0] = null; afterStep(replacements(S)); }
    },
    pool: pool, BUDGET: B, EL: EL, version: '3.0.0'
  };
})(typeof window !== 'undefined' ? window : globalThis);
