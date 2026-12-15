/* duel.js — 第 12 条：仿原神「七圣召唤」的卡牌对战「模型对决」
 *
 * 加载顺序（index.html 由队长接，必须排在 app.js / chat.js 之后）：
 *   duel-data.js → game-skill.js → duel.js
 * 依赖：window.DuelData（数值表）、window.GAME_SKILL（卡牌文案）、window.Game.catalog()（角色卡来源）
 *
 * ───────────────────────────── window.Duel ─────────────────────────────
 *   open() / close() / isOpen()      全屏对战图层（z-index 39，高于 chat 38，低于 viewer 40/41）
 *   handleBack()                     返回键：先收子层（选卡 / 选目标 / 规则）→ 再收对局 → 再收整层
 *   state()                          当前对局状态（没有对局时为 null）
 *   newGame(opts)                    开一局（opts.team0 / team1 / deck0 / deck1 / first / seed / mode0 / mode1）
 *   step(S, a0, a1)                  双方同时选行动 → 按先手权顺序揭示执行
 *   aiAction(S, p)                   贪心 AI（+一点随机）选一个行动
 *   autoReroll(S, p)                 AI 自动重掷
 *   sim(n, opts)                     AI 自对打 n 局，返回 { games, firstWinRate, avgRounds, draws, ... }
 *   legal(S, p) / costOf(S, p, a) / pendingOf(S, i) / resolveSwitch(ci)
 *
 * ───────────────────────────── 机制（照抄七圣召唤） ─────────────────────────────
 *   · 双方各 3 名角色卡，每名 10 点生命；3 名全倒判负。
 *   · 骰子 8 颗（火/水/冰/雷/风/草/岩 + 万能），每回合掷骰 → 可重掷 1 次 → 行动阶段 → 结束阶段。
 *     先手方第 1 回合只有 5 颗骰。骰面权重：当前角色元素 4、同队另两种元素各 3、万能 2、其余元素各 1。
 *   · 行动阶段：双方同时选行动 → 按先手权顺序揭示执行（先手方先结算；先手方打空对手当前角色时，
 *     后手方这一步的行动落空）→ 双方都「结束回合」后进入结束阶段。
 *   · 行动消耗骰子；本回合累计消耗 = 行动值，行动值小的一方拿下一回合先手（相等则本回合后手方拿）。
 *   · 普通攻击（1 元素 + 2 任意，1 物理伤害，+1 能量）/ 元素战技（2 元素 + 2 任意，2 元素伤害，+1 能量）/
 *     元素爆发（3 元素 + 2 任意，4 元素伤害，需 3 点能量，打空能量）/ 切换角色（1 任意）。
 *   · 元素附着与反应（蒸发 / 融化 / 超载 / 感电 / 冻结 / 扩散 / 燃烧 / 绽放 / 结晶 / 物理），反应表在
 *     duel-data.js 的 REACTION 里。风 / 岩自身不附着。
 *   · 手牌上限 10 张，每回合摸 2 张，起手 5 张；牌组 = 3 角色 + 20 张 skill / mcp 卡。
 *   · skill 卡 = 事件牌（一次性效果），mcp 卡 = 装备牌 / 常驻支援牌（支援每回合开始耐久 -1）。
 *
 * 数值预算表、反应倍率、卡牌价值表、平衡依据全部写在 duel-data.js 的文件头注释里。
 *
 * 硬约束：ES2019（不用 ?? / 可选链 / class fields / replaceAll / Object.fromEntries / .at() /
 * Array.flat）；模板字符串拼接 + esc()；颜色只用 app.css 变量 + 四个稀有度 hex + 卡包印刷色 + rgba()；
 * 动效只用 transform / opacity；所有可点元素是 <button> 且触摸目标 ≥ 44×44。
 */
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
  function nameOf(key) {
    var G = w.GAME_SKILL;
    return (G && G.byKey && G.byKey[key] && G.byKey[key].name) || key;
  }
  function ruleOf(key) {
    var G = w.GAME_SKILL;
    return (G && G.byKey && G.byKey[key] && G.byKey[key].rule) || '';
  }
  function iconOf(key) {
    var G = w.GAME_SKILL;
    return (G && G.byKey && G.byKey[key] && G.byKey[key].icon) || (D.CARDS[key] && D.CARDS[key].kind === 'support' ? 'plug' : 'bolt');
  }

  function pool() {
    var G = w.Game;
    if (!G || !G.catalog) return [];
    var c = G.catalog() || {};
    var all = c.all || (c.list || []).concat(c.mediaList || [], c.unratedList || [], c.legacyList || []);
    return all.filter(function (m) { return m && m.key && m.name && m.creator; });
  }

  function buildChar(m) {
    return {
      key: m.key, name: m.name, creator: m.creator, rarity: m.rarity || 'R',
      el: D.elOf(m), hp: B.HP, maxHp: B.HP, energy: 0, shield: 0, aura: null,
      equip: null, dead: false, frozen: 0, burn: 0,
      skills: D.skillsOf(m)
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

  function mkSide(idx, team, deck, mode, name) {
    return {
      idx: idx, name: name, mode: mode || null, isAI: !!mode,
      chars: team, active: 0,
      dice: [], rerolls: B.REROLLS, rerollAll: 0,
      hand: [], deck: deck.slice(), discard: [],
      supports: [],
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
      order: [0, 1], queue: [], pending: [null, null],
      over: false, winner: -1, phase: 'reroll', log: [], fx: []
    };
    S.sides = [
      mkSide(0, pickTeam(P, rng, opts.team0), mkDeck(rng, 20), opts.mode0 == null ? null : opts.mode0, opts.name0 || '我方'),
      mkSide(1, pickTeam(P, rng, opts.team1), mkDeck(rng, 20), opts.mode1 == null ? 'greedy' : opts.mode1, opts.name1 || '对手')
    ];
    draw(S, S.sides[0], B.START_HAND);
    draw(S, S.sides[1], B.START_HAND);
    startRound(S);
    return S;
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
    p.dice = d;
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
    if (idx.length) reroll(S, p, idx);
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
    if (p.dice.length < c.total) return false;
    if (!c.el) return true;
    var have = 0, i, d;
    for (i = 0; i < p.dice.length; i++) {
      d = p.dice[i];
      if (d === D.OMNI || d === c.elKey) have++;
    }
    return have >= c.el;
  }
  function pay(p, c) {
    var spec = [], omni = [], rest = [], use = [], i, d;
    for (i = 0; i < p.dice.length; i++) {
      d = p.dice[i];
      if (d === c.elKey) spec.push(i); else if (d === D.OMNI) omni.push(i); else rest.push(i);
    }
    var take = Math.min(c.el, spec.length);
    for (i = 0; i < take; i++) use.push(spec[i]);
    for (i = 0; i < c.el - take; i++) use.push(omni[i]);
    // 「任意」优先花杂色，其次多余的同色，最后才动万能
    var pool2 = rest.concat(spec.slice(take), omni.slice(c.el - take));
    for (i = 0; i < c.any && i < pool2.length; i++) use.push(pool2[i]);
    use.sort(function (x, y) { return y - x; });
    for (i = 0; i < use.length; i++) p.dice.splice(use[i], 1);
    return use.length;
  }

  /* ============================ 伤害 / 治疗 / 死亡 ============================ */
  function pendingOf(S, i) { return S.pending[i] || null; }
  function damageAfterArmor(ch, dmg) {
    return ch.equip && ch.equip.fx === 'armor' && dmg > 1 ? dmg - 1 : dmg;
  }
  function dealDmg(S, side, ci, dmg) {
    var ch = side.chars[ci];
    if (!ch || ch.dead || dmg <= 0) return 0;
    dmg = damageAfterArmor(ch, dmg);
    var ab = Math.min(ch.shield, dmg);
    ch.shield -= ab; dmg -= ab;
    var real = Math.min(ch.hp, dmg);
    ch.hp -= real;
    if (ch.hp <= 0) {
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
    var rx = D.reactionOf(tg.aura, el);
    if (rx) dmg += rx.dmg + (hasSup(p, 'reactUp') ? 1 : 0);
    var net = Math.max(0, damageAfterArmor(tg, dmg) - tg.shield);
    return { sk: sk, aura: tg.aura, el: el, dmg: dmg, rx: rx, net: net, loss: Math.min(tg.hp, net) };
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
    if (rx) tg.aura = null;
    else if (D.AURA_ELS.indexOf(el) >= 0) tg.aura = el;
    log(S, p.name + '「' + me.name + '」' + sk.name + (rx ? ' → ' + rx.name : '') + '，' + dmg + ' 点' + (el === D.PHYS ? '物理' : EL[el].name) + '伤害');
    pushFx(S, { kind: 'attack', fromSide: p.idx, fromIdx: p.active, toSide: o.idx, toIdx: o.active, el: el, dmg: f.loss, burst: a.t === 'burst', reaction: rx ? rx.name : '' });
    dealDmg(S, o, o.active, dmg);
    if (a.t !== 'burst') me.energy = Math.min(B.ENERGY_MAX, me.energy + sk.energy);
    if (me.equip && me.equip.fx === 'energyOnAct') me.energy = Math.min(B.ENERGY_MAX, me.energy + 1);
    if (S.over) return;
    /* 反应附带效果 */
    if (rx) {
      if (rx.fx === 'knock' && !tg.dead && hasBench(o)) { S.pending[o.idx] = { death: false }; log(S, '　超载击退：' + o.name + ' 必须切换角色'); }
      else if (rx.fx === 'shock' && !tg.dead) { o.tax += 1; log(S, '　感电：' + o.name + ' 下次行动骰耗 +1'); }
      else if (rx.fx === 'freeze' && !tg.dead) { tg.frozen = 1; log(S, '　冻结：' + tg.name + ' 下次行动不能使用技能'); }
      else if (rx.fx === 'burn' && !tg.dead) { tg.burn = rx.arg; log(S, '　燃烧：' + tg.name + ' 接下来 ' + rx.arg + ' 回合每回合开始受 1 点伤害'); }
      else if (rx.fx === 'seed') {
        var i, cand = [];
        for (i = 0; i < o.chars.length; i++) if (i !== o.active && !o.chars[i].dead) cand.push(i);
        if (cand.length) { var ti = pick(cand, S.rng); log(S, '　绽放：草原核命中 ' + o.chars[ti].name); dealDmg(S, o, ti, 1); }
      } else if (rx.fx === 'spread') {
        var j, old = f.aura;
        for (j = 0; j < o.chars.length; j++) {
          if (j !== o.active && !o.chars[j].dead && D.AURA_ELS.indexOf(old) >= 0) o.chars[j].aura = old;
        }
        log(S, '　扩散：' + (old ? EL[old].name : '') + '元素洒向对手其余角色');
      } else if (rx.fx === 'crystal') { me.shield += 1; log(S, '　结晶：' + me.name + ' 获得 1 点护盾'); }
    }
    if (S.over) return;
    /* 元素爆发附带效果 */
    if (a.t === 'burst') {
      var bf = D.BURST_FX[me.el];
      if (bf) {
        if (bf.fx === 'splash') {
          var k, c2 = [];
          for (k = 0; k < o.chars.length; k++) if (k !== o.active && !o.chars[k].dead) c2.push(k);
          if (c2.length) { var si = pick(c2, S.rng); log(S, '　' + bf.text); dealDmg(S, o, si, bf.arg); }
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
    p.discard.push(key);
    var o = S.sides[1 - p.idx], me = p.chars[p.active];
    log(S, p.name + ' 打出「' + nameOf(key) + '」');
    switch (c.fx) {
      case 'draw': draw(S, p, c.n); break;
      case 'atkBonus': p.mods.atkBonus += c.n; break;
      case 'discardOpp': oppDiscard(S, o, c.n); break;
      case 'taxOpp': o.tax += c.n; log(S, '　' + o.name + ' 下次行动骰耗 +' + c.n); break;
      case 'drawHeal': draw(S, p, c.n); heal(S, p, c.n); break;
      case 'snipe': {
        var ti = (a.to == null) ? bestTarget(o) : a.to;
        if (ti >= 0 && o.chars[ti] && !o.chars[ti].dead) { log(S, '　命中 ' + o.chars[ti].name); dealDmg(S, o, ti, c.n); }
        break;
      }
      case 'rerollAll': p.rerollAll += c.n; break;
      case 'breakSupport':
        if (o.supports.length) { var sk = o.supports.shift(); o.discard.push(sk.key); log(S, '　拆掉对手支援「' + nameOf(sk.key) + '」'); }
        else oppDiscard(S, o, 1);
        break;
      case 'discount': p.mods.discount += c.n; break;
      case 'strike': dealDmg(S, o, o.active, c.n); break;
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
        me.equip = { key: key, fx: c.fx, n: c.n };
        log(S, '　' + me.name + ' 装备「' + nameOf(key) + '」');
        break;
    }
  }

  function exec(S, p, a) {
    var me = p.chars[p.active];
    if (!a || a.type === 'end') {
      if (!p.ended) { p.ended = true; log(S, p.name + ' 结束回合'); }
      return;
    }
    if (me.frozen > 0) me.frozen = 0;
    var c = costOf(S, p, a);
    if (!canPay(p, c)) { p.ended = true; log(S, p.name + ' 骰子不足，结束回合'); return; }
    pay(p, c);
    p.spent += c.total;
    p.mods.discount = 0;
    p.tax = 0;
    if (a.type === 'card') playCard(S, p, a);
    else if (a.type === 'switch') {
      if (p.mods.freeSwitch > 0) p.mods.freeSwitch--;
      else if (hasSup(p, 'switchFree')) p.switchedFree = true;
      doSwitch(S, p, a.to, false);
    } else attack(S, p, a);
  }

  function legal(S, p) {
    var out = [], me = p.chars[p.active], i;
    if (p.ended) return [{ type: 'end' }];
    var pd = pendingOf(S, p.idx);
    if (pd) {
      for (i = 0; i < 3; i++) if (i !== p.active && !p.chars[i].dead) out.push({ type: 'switch', to: i });
      if (!out.length) out.push({ type: 'end' });
      return out;
    }
    if (me.dead) return [{ type: 'end' }];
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
    S.order = [S.first, 1 - S.first];
    S.queue = [];
    for (var i = 0; i < 2; i++) {
      var p = S.sides[i], j;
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
          dealDmg(S, p, j, 1);
          if (S.over) return;
        }
      }
      rollDice(S, p, (S.round === 1 && i === S.first) ? B.FIRST_DICE : B.DICE);
      supFx(S, p, 'start');
      draw(S, p, B.DRAW);
      supFx(S, p, 'draw');
    }
    S.phase = 'reroll';
    log(S, '—— 第 ' + S.round + ' 回合 · 先手 ' + S.sides[S.first].name + ' ——');
  }

  function endRound(S) {
    for (var i = 0; i < 2; i++) {
      var p = S.sides[i], j;
      supFx(S, p, 'end');
      for (j = 0; j < 3; j++) p.chars[j].frozen = 0;
      p.dice = [];
    }
    var a = S.sides[0].spent, b = S.sides[1].spent;
    if (a < b) S.first = 0; else if (b < a) S.first = 1; else S.first = 1 - S.first;
    startRound(S);
  }

  function forfeitHead(S, i) {
    if (S.queue.length && S.queue[0].i === i) {
      S.queue.shift();
      log(S, S.sides[i].name + ' 的行动落空');
    }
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

  /* 队列：先手方行动 → 后手方行动。遇到强制切换（死亡 / 击退）就地处理；人类方留给界面。 */
  function runQueue(S) {
    while (S.queue.length && !S.over) {
      var it = S.queue[0], p = S.sides[it.i];
      if (p.ended) { S.queue.shift(); continue; }
      var a = it.a || { type: 'end' };
      var pd = pendingOf(S, p.idx);
      if (pd) {
        // 强制切换（倒下 / 被击退）：必须先换人，这一步的行动作废
        var to = p.isAI ? aiPickSwitch(S, p) : -1;
        if (to < 0) return 'pending';
        doSwitch(S, p, to, true);
        S.pending[p.idx] = null;
        log(S, p.name + ' 的行动落空');
        S.queue.shift();
        continue;
      }
      S.queue.shift();
      exec(S, p, a);
    }
    if (S.over) return 'over';
    for (var i = 0; i < 2; i++) {
      var q = S.sides[i];
      if (pendingOf(S, i)) {
        if (!q.isAI) return 'pending';
        doSwitch(S, q, aiPickSwitch(S, q), true);
        S.pending[i] = null;
      }
    }
    if (S.sides[0].ended && S.sides[1].ended) {
      endRound(S);
      if (S.over) return 'over';
      for (var k = 0; k < 2; k++) {
        var r = S.sides[k];
        if (pendingOf(S, k)) {
          if (!r.isAI) return 'pending';
          doSwitch(S, r, aiPickSwitch(S, r), true);
          S.pending[k] = null;
        }
      }
    }
    return 'ok';
  }

  function step(S, a0, a1) {
    if (!S || S.over) return 'over';
    if (S.phase !== 'action') return 'wait';
    var acts = [a0 || { type: 'end' }, a1 || { type: 'end' }], k;
    for (k = 0; k < 2; k++) if (S.sides[k].ended) acts[k] = { type: 'end' };
    S.queue = [{ i: S.order[0], a: acts[S.order[0]] }, { i: S.order[1], a: acts[S.order[1]] }];
    return runQueue(S);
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
      if (rx.fx === 'knock' || rx.fx === 'freeze' || rx.fx === 'shock') v += 6;
      else if (rx.fx === 'burn') v += 5;
      else if (rx.fx === 'seed') v += 4;
      else v += 3;
    }
    return v - cost * 1.2;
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
      var sc = scoreAction(S, p, acts[i]) + S.rng() * 2;
      if (sc > bs) { bs = sc; best = acts[i]; }
    }
    return best;
  }

  /* ============================ 自对打模拟 ============================ */
  function sim(n, opts) {
    opts = opts || {};
    var P = opts.pool || pool(), mode = opts.mode || 'greedy';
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
        step(S, aiAction(S, S.sides[0]), aiAction(S, S.sides[1]));
      }
      games++;
      rounds += S.round;
      hist[S.round] = (hist[S.round] || 0) + 1;
      if (S.round > B.ROUND_CAP) capped++;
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
  var statLoaded = false;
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
      if (o && o.sel && o.sel.length === 3) sel = o.sel.slice();
      if (!unsaved) saved = (o && o.game && typeof o.game === 'object') ? o.game : null;
    } catch (e) { /* 存档坏了就当没有 */ }
  }
  /** 写存档。game === undefined 表示只写战绩 / 阵容、不动对局快照；null 表示清掉快照；对象表示写入快照。 */
  function persist(game) {
    if (game !== undefined) { saved = game; unsaved = true; }   // 先更内存：就算没有 Native 桥，本会话内再开层也能接回来
    try {
      var N = w.Native;
      if (!N || !N.writeFile) return;
      N.writeFile(FILE, JSON.stringify(Object.assign({}, stat, { sel: sel, game: saved })));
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
      return { v: 1, seed: (S.rng && S.rng.state) ? S.rng.state() : 1, marks: JSON.parse(JSON.stringify(marks)), S: JSON.parse(JSON.stringify(c)) };
    } catch (e) { return null; }
  }
  /** P2-17：关层 / 回菜单前把整局写回存档。内存里没有对局时别碰存档里的快照（换个阵容不等于放弃上一局）。 */
  function saveGame() {
    if (!S) { persist(); return; }
    persist(S.over ? null : snapNow());
  }
  /** P2-17：把快照还原成能继续打的 S。任何一处形状不对就整份作废（宁可回菜单，也不要半截对局）。 */
  function restoreGame(g) {
    try {
      if (!g || g.v !== 1 || !g.S) return null;
      // 深拷贝一份再接回内存：存档对象（saved）不能和活着的 S 共用引用，否则后面写存档会把 rng / pool 一起序列化进去
      var T = JSON.parse(JSON.stringify(g.S)), i, k;
      if (T.over || !T.sides || T.sides.length !== 2) return null;
      if (T.phase !== 'reroll' && T.phase !== 'action') return null;
      if (typeof T.round !== 'number' || (T.first !== 0 && T.first !== 1)) return null;
      var map = modelMap();
      for (i = 0; i < 2; i++) {
        var p = T.sides[i];
        if (!p || !p.chars || p.chars.length !== 3) return null;
        if (!p.hand || !p.deck || !p.discard || !p.supports || !p.dice || !p.mods) return null;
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
      if (!T.queue) T.queue = [];
      if (!T.pending || T.pending.length !== 2) T.pending = [null, null];
      if (!T.order || T.order.length !== 2) T.order = [T.first, 1 - T.first];
      return T;
    } catch (e) { return null; }
  }

  function ensure() {
    if (layer) return layer;
    layer = doc.createElement('section');
    layer.className = 'duel';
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

  function charHtml(p, i, mine) {
    var ch = p.chars[i], act = i === p.active, h = '';
    var change = mine && !act && !ch.dead && (pendingOf(S, 0) ||
      (S.phase === 'action' && !p.ended && canPay(p, costOf(S, p, { type: 'switch' }))));
    var tag = mine ? 'button type="button"' + (change ? '' : ' disabled') : 'div';
    var close = mine ? 'button' : 'div';
    h += '<' + tag + ' class="dl-ch' + (act ? ' on' : '') + (ch.dead ? ' dead' : '') + '"' +
      (mine ? ' data-dl="switch" data-i="' + i + '"' : '') + ' style="--el:' + cssOf(ch.el) + '">';
    h += '<span class="dl-ch-hd"><b class="dl-el">' + glyph(ch.el) + '</b><i class="dl-ch-nm">' + esc(ch.name) + '</i></span>';
    h += '<span class="dl-hp"><i style="width:' + Math.round(ch.hp / ch.maxHp * 100) + '%"></i></span>';
    h += '<span class="dl-ch-ft"><b class="dl-hpn">' + ch.hp + '/' + ch.maxHp + '</b>';
    h += '<span class="dl-en">';
    for (var e = 0; e < B.ENERGY_MAX; e++) h += '<i class="' + (e < ch.energy ? 'f' : '') + '"></i>';
    h += '</span></span>';
    h += '<span class="dl-badges">';
    if (ch.aura) h += '<i class="dl-bg dl-aura" style="--el:' + cssOf(ch.aura) + '">附' + glyph(ch.aura) + '</i>';
    if (ch.shield > 0) h += '<i class="dl-bg">盾' + ch.shield + '</i>';
    if (ch.equip) h += '<i class="dl-bg">装</i>';
    if (ch.burn > 0) h += '<i class="dl-bg">燃' + ch.burn + '</i>';
    if (ch.frozen > 0) h += '<i class="dl-bg">冻</i>';
    if (ch.dead) h += '<i class="dl-bg">倒下</i>';
    h += '</span>';
    h += '</' + close + '>';
    return h;
  }
  function diceHtml(p, mine) {
    var h = '<div class="dl-dice">', i;
    for (i = 0; i < p.dice.length; i++) {
      var k = p.dice[i];
      if (mine && S.phase === 'reroll' && p.rerolls && !pendingOf(S, 0)) {
        h += '<button type="button" class="dl-die' + (marks[i] ? ' mark' : '') + '" data-dl="die" aria-pressed="' + !!marks[i] + '" data-i="' + i + '" style="--el:' + cssOf(k) + '" aria-label="骰子 ' + EL[k].name + (marks[i] ? '，已选重掷' : '') + '">' + glyph(k) + '</button>';
      } else {
        h += '<span class="dl-die" style="--el:' + cssOf(k) + '">' + glyph(k) + '</span>';
      }
    }
    if (!p.dice.length) h += '<span class="dl-dice-none">骰子用完了</span>';
    h += '</div>';
    return h;
  }
  function supHtml(p) {
    if (!p.supports.length && !p.chars[p.active].equip) return '';
    var h = '<div class="dl-sup">', i;
    for (i = 0; i < p.supports.length; i++) h += '<i class="dl-sp">' + esc(nameOf(p.supports[i].key)) + ' ' + p.supports[i].hp + '</i>';
    var eq = p.chars[p.active].equip;
    if (eq) h += '<i class="dl-sp dl-sp-eq">' + esc(nameOf(eq.key)) + '</i>';
    h += '</div>';
    return h;
  }
  function logHtml() {
    var n = S.log.length, from = Math.max(0, n - 8), h = '';
    for (var i = from; i < n; i++) h += '<p>' + esc(S.log[i]) + '</p>';
    return h;
  }
  function actBtn(t, label, sub, on, why) {
    return '<button type="button" class="dl-act' + (on ? '' : ' off') + '" data-dl="act" data-t="' + t + '"' + (on ? '' : ' disabled') + '>' +
      '<b>' + label + '</b><small>' + esc(on ? sub : why) + '</small></button>';
  }
  function actsHtml() {
    var me = S.sides[0], ch = me.chars[me.active], h = '', i;
    if (pendingOf(S, 0)) return '';
    if (S.phase === 'reroll') {
      var n = Object.keys(marks).length;
      return '<div class="dl-acts">' +
        '<button class="dl-act" data-dl="suggest"' + (!me.rerolls || !rerollChoices(me).length ? ' disabled' : '') + '><b>推荐选骰</b><small>保留' + glyph(ch.el) + '和万能</small></button>' +
        '<button class="dl-act" data-dl="reroll"' + (!me.rerolls || !n ? ' disabled' : '') + '><b>重掷 ' + n + ' 颗</b><small>剩余 ' + me.rerolls + ' 次</small></button>' +
        '<button class="dl-act dl-main" data-dl="keep"><b>确认骰子</b><small>进入行动</small></button></div>';
    }
    if (me.ended) {
      return '<div class="dl-acts"><button type="button" class="dl-act off" disabled><b>已结束回合</b><small>对手行动中</small></button></div>';
    }
    var frozen = ch.frozen > 0;
    for (i = 0; i < 3; i++) {
      var t = i === 0 ? 'atk' : (i === 1 ? 'skill' : 'burst');
      var sk = ch.skills[i], c = costOf(S, me, { type: 'act', t: t });
      var can = !frozen && !ch.dead && canPay(me, c) && (t !== 'burst' || ch.energy >= B.ENERGY_MAX);
      var f = forecast(S, me, {t:t});
      var why = frozen ? '被冻结' : t === 'burst' && ch.energy < B.ENERGY_MAX
        ? '能量 ' + ch.energy + '/' + B.ENERGY_MAX : '需' + c.total + '骰含' + c.el + glyph(ch.el);
      var subline = (f.rx ? f.rx.name : '预计') + ' −' + f.loss + ' · ' + c.total + '骰';
      h += actBtn(t, sk.name, subline, can, why);
    }
    h += '<button type="button" class="dl-act" data-dl="end"><b>结束回合</b><small>已用 ' + me.spent + ' 骰</small></button>';
    return '<div class="dl-acts">' + h + '</div>';
  }
  function handHtml() {
    var me = S.sides[0], h = '<div class="dl-hand">', i, seen = {};
    for (i = 0; i < me.hand.length; i++) {
      var k = me.hand[i];
      if (seen[k]) continue;
      seen[k] = 1;
      var c = D.CARDS[k], cost = costOf(S, me, { type: 'card', key: k });
      var can = S.phase === 'action' && !pendingOf(S, 0) && !me.ended && canPay(me, cost);
      var copies = me.hand.filter(function (id) { return id === k; }).length;
      h += '<button type="button" class="dl-card' + (can ? '' : ' off') + '" data-dl="card" data-k="' + esc(k) + '"' + (can ? '' : ' disabled') + ' style="--rc:' + (w.GAME_SKILL && w.GAME_SKILL.byKey[k] ? w.GAME_SKILL.RARITY_COLOR[w.GAME_SKILL.byKey[k].rarity] : '#8a94a6') + '">' +
        '<span class="dl-card-hd"><b>' + cost.total + ' 骰</b><i>' + (c.kind === 'event' ? '事件' : (c.kind === 'support' ? '支援' : '装备')) + '</i></span>' +
        '<span class="dl-card-ic">' + (w.GAME_SKILL ? w.GAME_SKILL.iconSvg(iconOf(k)) : '') + '</span>' +
        '<b class="dl-card-nm">' + (copies > 1 ? '×' + copies + ' ' : '') + esc(nameOf(k)) + '</b>' +
        '<small class="dl-card-rl">' + esc(ruleOf(k)) + '</small></button>';
    }
    if (!me.hand.length) h += '<span class="dl-hand-none">手牌空了</span>';
    h += '</div>';
    return h;
  }
  function bannerHtml() {
    if (pendingOf(S, 0)) {
      return '<div class="dl-banner"><b>' + (S.pending[0].death ? '角色倒下了' : '被击退') + '</b>' +
        '<span>点我方一名角色接替上场（不消耗骰子）</span></div>';
    }
    if (S.phase === 'action' && S.sides[0].ended) {
      return '<div class="dl-banner"><b>已结束回合</b><span>对手还在行动，稍等</span></div>';
    }
    return '';
  }
  function resultHtml() {
    var win = S.winner === 0, draw = S.winner < 0;
    return '<div class="dl-result"><b>' + (draw ? '平局' : (win ? '胜利' : '落败')) + '</b>' +
      '<span>第 ' + S.round + ' 回合结束</span>' +
      '<span>剩余生命　我方 ' + totalHp(S.sides[0]) + '　对手 ' + totalHp(S.sides[1]) + '</span>' +
      '<span class="dl-result-btns"><button type="button" class="dl-btn" data-dl="again">再来一局</button>' +
      '<button type="button" class="dl-btn" data-dl="menu">返回菜单</button></span></div>';
  }
  function playHtml() {
    var me = S.sides[0], op = S.sides[1], h = '';
    h += '<div class="dl-top">';
    h += '<button type="button" class="dl-ib" data-dl="back">‹ 返回</button>';
    h += '<b class="dl-title">第 ' + S.round + ' 回合 · 先手 ' + esc(S.sides[S.first].name) + '</b>';
    h += '<button type="button" class="dl-ib" data-dl="help">规则</button>';
    h += '</div>';
    h += '<div class="dl-opp"><div class="dl-row">' + charHtml(op, 0, false) + charHtml(op, 1, false) + charHtml(op, 2, false) + '</div>' +
      diceHtml(op, false) + supHtml(op) + '</div>';
    h += '<div class="dl-mid"><div class="dl-stage-box" id="dlStageBox"></div><div class="dl-log">' + logHtml() + '</div></div>';
    var active = me.chars[me.active], roll = S.phase === 'reroll';
    var tips = roll ? (me.rerolls ? '点选要重掷的骰子' : '重掷完毕，请确认') :
      '点替补换人 · ' + costOf(S, me, {type:'switch'}).total + ' 骰';
    if (active.frozen && !roll) tips = '冻结中，可出牌或换人';
    var extra = !roll && me.rerollAll && me.dice.length ? '<button data-dl="all">全部重掷 ×' + me.rerollAll + '</button>' : '';
    h += '<div class="dl-me">' + (bannerHtml() || '<div class="dl-guide"><b>' + (roll ? '投骰' : '行动') + ' · ' + glyph(active.el) + '系</b>' + (extra || tips) + '</div>') +
      '<div class="dl-row">' + charHtml(me, 0, true) + charHtml(me, 1, true) + charHtml(me, 2, true) + '</div>' +
      diceHtml(me, true) + supHtml(me) + actsHtml() + '</div>';
    h += handHtml();
    if (S.over) h += resultHtml();
    return h;
  }

  function fillTeam() {
    var map = modelMap(), used = {}, options = shuffle(pool().slice(), Math.random);
    sel.forEach(function (k) { if (map[k]) used[D.elOf(map[k])] = true; });
    sel = sel.map(function (k) {
      if (map[k]) return k;
      var m = options.find(function (c) { return !used[D.elOf(c)]; }) || options.pop();
      if (!m) return null;
      used[D.elOf(m)] = true;
      return m.key;
    });
  }
  function menuHtml() {
    fillTeam();
    var team = teamFromSel() || [];
    var h = '<div class="dl-top"><button class="dl-ib" data-dl="back">‹ 返回</button>' +
      '<b class="dl-title">模型对决</b><button class="dl-ib" data-dl="help">规则</button></div>' +
      '<div class="dl-menu"><div class="dl-night"><canvas width="900" height="380"></canvas>' +
      team.map(function(m) { return '<img alt="" src="' + esc(w.DuelStage.portrait(m)) + '">'; }).join('') +
      '</div><div class="dl-caption"><strong>出战阵容</strong><span>' + stat.win + ' 胜　' + stat.lose + ' 负　' + stat.draw + ' 平</span></div>' +
      '<div class="dl-team">';
    team.forEach(function (m, i) {
      var el = D.elOf(m);
      h += '<button class="dl-slot" data-dl="slot" data-i="' + i + '" style="--el:' + cssOf(el) + '">' +
        '<b class="dl-el">' + glyph(el) + '</b><span class="dl-slot-tx"><b>' + esc(m.name) + '</b>' +
        '<small>' + (i ? '替补' : '首发') + ' · ' + esc(D.BURST_FX[el].text) + '</small></span><i>换人 ›</i></button>';
    });
    h += '</div><div class="dl-menu-btns"><button class="dl-btn" data-dl="rand">随机一队</button>' +
      '<button class="dl-btn dl-main" data-dl="start">' + (saved ? '另开新局' : '开始对战') + '</button></div>';
    if (saved) h += '<button class="dl-btn dl-resume" data-dl="resume">继续第 ' + saved.S.round + ' 回合</button>';
    return h + '<p class="dl-stat">' + (saved ? '另开新局将替换尚未结束的对战' : '先发角色决定起手元素，击败对方三名角色获胜') + '</p></div>';
  }

  function pickHtml() {
    var P = pool().slice(), f = sub.rar || 'ALL', h = '';
    P.sort(function (a, b) {
      var ta = (w.GAME_SKILL ? w.GAME_SKILL.TIER[a.rarity || 'R'] : 1) || 1, tb = (w.GAME_SKILL ? w.GAME_SKILL.TIER[b.rarity || 'R'] : 1) || 1;
      if (ta !== tb) return tb - ta;
      return String(a.name).localeCompare(String(b.name));
    });
    var list = P.filter(function (m) {
      return (f === 'ALL' || (m.rarity || 'R') === f) && (!sub.el || D.elOf(m) === sub.el);
    });
    h += '<div class="dl-top"><button type="button" class="dl-ib" data-dl="subback">‹ 返回</button>' +
      '<b class="dl-title">挑第 ' + (sub.slot + 1) + ' 名角色</b><button type="button" class="dl-ib" data-dl="rand1">随机</button></div>';
    h += '<div class="dl-chips">';
    ['ALL', 'UR', 'SSR', 'SR', 'R'].forEach(function (r) {
      h += '<button type="button" class="dl-chip' + (f === r ? ' on' : '') + '" data-dl="chip" data-r="' + r + '">' + (r === 'ALL' ? '全部' : r) + '</button>';
    });
    h += '</div>';
    h += '<div class="dl-elements">' + D.ELEMENTS.map(function (k) {
      return '<button data-dl="element" data-el="' + k + '" style="--el:' + cssOf(k) +
        '" aria-pressed="' + (sub.el === k) + '">' + glyph(k) + '</button>';
    }).join('') + '</div><div class="dl-pick">';
    for (var i = 0; i < list.length; i++) {
      var m = list[i], el = D.elOf(m);
      h += '<button type="button" class="dl-pk" data-dl="pick" data-key="' + esc(m.key) + '">' +
        '<b class="dl-el" style="--el:' + cssOf(el) + '">' + glyph(el) + '</b>' +
        '<span class="dl-pk-tx"><b>' + esc(m.name) + '</b><small>' + esc(m.creator) + ' · ' + esc(D.skillsOf(m)[2].name) + '</small></span>' +
        '<i class="dl-pk-r" style="--rc:' + (w.GAME_SKILL ? w.GAME_SKILL.RARITY_COLOR[m.rarity || 'R'] : '#8a94a6') + '">' + esc(m.rarity || 'R') + '</i></button>';
    }
    if (!list.length) h += '<p class="dl-none">没有符合条件的角色，试试其他元素或稀有度</p>';
    h += '</div>';
    return h;
  }
  function targetHtml() {
    var op = S.sides[1], h = '';
    h += '<div class="dl-top"><button type="button" class="dl-ib" data-dl="subback">‹ 返回</button>' +
      '<b class="dl-title">选目标</b><button type="button" class="dl-ib" data-dl="help">规则</button></div>';
    h += '<div class="dl-menu"><p class="dl-lead">「' + esc(nameOf(sub.key)) + '」：' + esc(ruleOf(sub.key)) + '</p>';
    h += '<div class="dl-team">';
    for (var i = 0; i < 3; i++) {
      var c = op.chars[i];
      h += '<button type="button" class="dl-slot' + (c.dead ? ' off' : '') + '" data-dl="target" data-i="' + i + '"' + (c.dead ? ' disabled' : '') + '>' +
        '<b class="dl-el" style="--el:' + cssOf(c.el) + '">' + glyph(c.el) + '</b>' +
        '<span class="dl-slot-tx"><b>' + esc(c.name) + '</b><small>生命 ' + c.hp + '/' + c.maxHp + (c.dead ? ' · 已倒下' : '') + '</small></span></button>';
    }
    h += '</div></div>';
    return h;
  }
  function helpHtml() {
    return '<div class="dl-top"><button type="button" class="dl-ib" data-dl="subback">‹ 返回</button>' +
      '<b class="dl-title">规则速查</b><span class="dl-ib dl-ib-ph"></span></div>' +
      '<div class="dl-help">' +
      '<h3>回合流程</h3><p>掷 8 颗元素骰（先手方第 1 回合只有 5 颗）→ 可重掷 1 次 → 行动阶段双方同时选行动、按先手权顺序揭示执行 → 双方都结束回合后进入结束阶段。</p>' +
      '<h3>行动与先手</h3><p>普通攻击 1 元素 + 2 任意（1 物理伤害）、元素战技 2 元素 + 2 任意（2 元素伤害）、元素爆发 3 元素 + 2 任意（4 元素伤害，需 3 点能量）、切换角色 1 任意。本回合累计消耗的骰子越少，下回合越先手。</p>' +
      '<h3>元素反应</h3><p>火 + 水 蒸发 +2、火 + 冰 融化 +2、火 + 雷 超载 +1（击退）、水 + 雷 感电 +1（下次行动骰耗 +1）、水 + 冰 冻结 +1（下次不能用技能）、火 + 草 燃烧 +1、水 + 草 绽放 +1、风 扩散 +1、岩 结晶 +1（护盾）。物理不反应。</p>' +
      '<h3>卡牌</h3><p>skill 卡 = 事件牌（一次性效果）；mcp 卡 = 装备牌（挂在角色身上）或支援牌（带耐久，每回合开始 -1）。手牌上限 10 张，每回合摸 2 张。</p>' +
      '<h3>胜负</h3><p>3 名角色各 10 点生命，全部倒下判负。</p>' +
      '</div>';
  }

  /* t45：投骰 → 出牌 → 结算 三段衔接。render() 每次都整体重写 innerHTML，没有「旧内容淡出」的对象，
   * 所以只在阶段真的变了的那一次渲染，给被换掉的那几个区块挂 160ms 进场（淡入 + 8px 上浮）。
   * 同阶段内的点击（选骰 / 重掷 / 出牌 / 切人）prev === cur，一律不叠动效。 */
  function phaseOf() {
    if (sub) return 'sub';
    if (!S) return 'menu';
    if (S.over) return 'over';
    return S.phase === 'reroll' ? 'reroll' : 'action';
  }
  function markPhase(prev, cur) {
    if (!prev || prev === cur || !layer) return;
    var sel = cur === 'over' ? '.dl-result'
      : (cur === 'action' ? '.dl-acts, .dl-hand'
        : (cur === 'reroll' ? '.dl-me .dl-dice, .dl-acts, .dl-hand' : ''));
    if (!sel) return;                       // 菜单 / 选角 / 规则 / 选目标：整屏换内容，不在本轮衔接范围内
    try {
      var ns = layer.querySelectorAll(sel);
      for (var i = 0; i < ns.length; i++) ns[i].classList.add('dl-ph-in');
    } catch (e) { /* 动效挂不上不影响对局 */ }
  }

  function render() {
    if (!layer) return;
    var prevPhase = lastPhase;
    var h;
    if (sub) h = sub.kind === 'pick' ? pickHtml() : (sub.kind === 'target' ? targetHtml() : helpHtml());
    else if (!S) h = menuHtml();
    else h = playHtml();
    var hand = layer.querySelector('.dl-hand'), scroll = hand ? hand.scrollLeft : 0;
    layer.innerHTML = h;
    var sky = layer.querySelector('.dl-night canvas');
    if (sky) {
      sky.width = sky.clientWidth * 2; sky.height = sky.clientHeight * 2;
      w.DuelStage.night(sky.getContext('2d'), sky.width, sky.height);
    }
    hand = layer.querySelector('.dl-hand');
    if (hand) hand.scrollLeft = scroll;
    lastPhase = phaseOf();
    markPhase(prevPhase, lastPhase);
    var lg = layer.querySelector('.dl-log');
    if (lg) lg.scrollTop = 1e9;
    var stageHost = layer.querySelector('#dlStageBox');
    if (w.DuelStage) {
      if (stageHost && S && !sub) {
        w.DuelStage.mount(stageHost, S);
        var fxs = S.fx && S.fx.length ? S.fx.splice(0, S.fx.length) : [];
        w.DuelStage.sync(S, fxs);
      } else {
        w.DuelStage.unmount();
      }
    }
  }

  function teamFromSel() {
    var map = modelMap(), out = [], i;
    for (i = 0; i < 3; i++) if (sel[i] && map[sel[i]]) out.push(map[sel[i]]);
    return out.length === 3 ? out : null;
  }
  function startGame() {
    var t = teamFromSel();
    S = newGame({ team0: t, mode0: null, mode1: 'greedy', seed: (Date.now() & 0x7fffffff) || 7 });
    marks = {};
    autoReroll(S, S.sides[1]);
    saveGame();               // P2-17：新开一局立刻顶掉存档里的旧快照
    render();
  }
  function drain() {
    var guard = 0;
    while (S && !S.over && S.phase === 'action' && !pendingOf(S, 0) &&
           S.sides[0].ended && !S.sides[1].ended && guard++ < 60) {
      step(S, { type: 'end' }, aiAction(S, S.sides[1]));
    }
  }
  /** 把对手没走完的行动补完；分出胜负就记一次战绩（每局只记一次）。 */
  function settle() {
    drain();
    if (S && S.over && !S.tallied) {
      S.tallied = true;
      if (S.winner === 0) stat.win++; else if (S.winner === 1) stat.lose++; else stat.draw++;
      stat.reactions += S.reactions || 0;
      stat.bursts += S.bursts || 0;
      if (S.winner === 0 && alive(S.sides[0]) === 3) stat.flawless++;
      persist(null);          // P2-17：打完的局不留快照，胜负已经记进战绩
    }
  }
  function afterStep(r) {
    settle();
    if (S && S.phase === 'reroll' && !S.over) autoReroll(S, S.sides[1]);
    if (!S.over) saveGame();
    render();
    return r;
  }
  function playerAct(a) {
    if (!S || S.over || S.phase !== 'action') return;
    if (pendingOf(S, 0) || S.sides[0].ended) return;
    var a1 = aiAction(S, S.sides[1]);
    afterStep(step(S, a, a1));
  }

  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-dl]') : null;
    if (!t || t.disabled) return;
    var k = t.getAttribute('data-dl');
    if (S && S.over && k !== 'again' && k !== 'menu' && k !== 'back') return;
    if (k === 'back') { handleBack(); return; }
    if (k === 'subback') { sub = null; render(); return; }
    if (k === 'help') { sub = { kind: 'help' }; render(); return; }
    if (k === 'slot') { sub = { kind: 'pick', slot: +t.getAttribute('data-i'), rar: 'ALL' }; render(); return; }
    if (k === 'chip') { if (sub && sub.kind === 'pick') { sub.rar = t.getAttribute('data-r'); render(); } return; }
    if (k === 'element') { sub.el = sub.el === t.dataset.el ? '' : t.dataset.el; render(); return; }
    if (k === 'pick') {
      var key = t.getAttribute('data-key'), slot = sub ? sub.slot : 0;
      sel[slot] = key; saveStat(); sub = null; render(); return;
    }
    if (k === 'rand1') {
      var P = pool();
      if (P.length && sub) { sel[sub.slot] = pick(P, Math.random).key; saveStat(); }
      sub = null; render(); return;
    }
    if (k === 'rand') {
      sel = [null, null, null]; fillTeam();
      saveStat(); render(); return;
    }
    if (k === 'resume') { resumeGame(); render(); return; }
    if (k === 'start') { startGame(); return; }
    if (k === 'again') { startGame(); return; }
    if (k === 'menu') { saveGame(); S = null; marks = {}; render(); return; }
    if (!S) return;
    if (k === 'suggest') {
      marks = {};
      rerollChoices(S.sides[0]).forEach(function (i) { marks[i] = 1; });
      render(); return;
    }
    if (k === 'all') {
      var side = S.sides[0];
      side.rerollAll--;
      rollDice(S, side, side.dice.length);
      log(S, '我方使用额外机会，重新投掷所有剩余骰子');
      saveGame(); render(); return;
    }
    if (k === 'die') {
      if (S.phase !== 'reroll') return;
      var di = +t.getAttribute('data-i');
      if (marks[di]) delete marks[di]; else marks[di] = 1;
      render(); return;
    }
    if (k === 'reroll') {
      if (S.phase !== 'reroll') return;
      var idx = Object.keys(marks).map(Number);
      if (!idx.length) return;
      if (reroll(S, S.sides[0], idx)) { marks = {}; saveGame(); render(); }
      return;
    }
    if (k === 'keep') {
      if (S.phase !== 'reroll') return;
      marks = {};
      S.phase = 'action';
      log(S, S.sides[0].name + ' 确认骰子，行动阶段开始');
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
        if (doSwitch(S, me, i2, true)) { S.pending[0] = null; forfeitHead(S, 0); afterStep(runQueue(S)); }
        return;
      }
      if (S.phase !== 'action' || S.sides[0].ended) return;
      var a = { type: 'switch', to: i2 };
      if (!canPay(S.sides[0], costOf(S, S.sides[0], a))) return;
      playerAct(a); return;
    }
    if (k === 'card') {
      if (S.phase !== 'action' || pendingOf(S, 0)) return;
      var ck = t.getAttribute('data-k'), ca = { type: 'card', key: ck };
      if (!canPay(S.sides[0], costOf(S, S.sides[0], ca))) return;
      if (D.CARDS[ck].fx === 'snipe') { sub = { kind: 'target', key: ck }; render(); return; }
      playerAct(ca); return;
    }
    if (k === 'target') {
      var ti = +t.getAttribute('data-i'), ck2 = sub ? sub.key : null;
      sub = null;
      if (ck2) playerAct({ type: 'card', key: ck2, to: ti });
      return;
    }
  }

  function handleBack() {
    if (!opened) return false;
    if (sub) { sub = null; render(); return true; }
    if (S) { saveGame(); S = null; marks = {}; render(); return true; }   // P2-17：回菜单也不丢这一局
    close();
    return true;
  }
  function open() {
    ensure();
    if (opened) return;
    clearTimers();            // P1-6：先把上一轮残留的定时器掐掉，别让它们回来抹掉本次的状态
    opened = true;
    lastPhase = '';           // t45：首屏不叠内容动效，层自己正在进场
    layer.hidden = false;
    doc.body.classList.add('duel-open');
    loadStat();
    resumeGame();
    render();
    later(function () { if (layer && opened) layer.classList.remove('out'); }, 20);
  }
  function resumeGame() {
    if (!S && saved) {
      var g = restoreGame(saved);
      if (g) {
        S = g;
        marks = (saved.marks && typeof saved.marks === 'object') ? JSON.parse(JSON.stringify(saved.marks)) : {};
        settle();               // 对手没走完的行动补完；分出胜负就记战绩
        if (S.phase !== 'reroll') marks = {};
      } else { saved = null; persist(); }
    }
  }
  function close() {
    if (!opened) return;
    opened = false; sub = null;
    lastPhase = '';           // t45：关层后复位，下次开层首屏不叠内容动效
    saveGame();               // P2-17：关层前先把整局（回合 / 双方状态 / 战绩）写回存档
    S = null; marks = {};
    if (w.DuelStage && w.DuelStage.unmount) w.DuelStage.unmount();
    layer.classList.add('out');
    doc.body.classList.remove('duel-open');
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
  var prevBack = w.__onBack;
  w.__onBack = function () {
    if (opened && handleBack()) return true;
    return prevBack ? prevBack.apply(w, arguments) : false;
  };

  w.Duel = {
    open: open, close: close, isOpen: isOpen,
    handleBack: handleBack, state: function () { return S; },
    stats: function () {
      if (!statLoaded) loadStat();
      return Object.assign({}, stat);
    },
    newGame: newGame, step: step, sim: sim, aiAction: aiAction, autoReroll: autoReroll,
    legal: legal, costOf: costOf, canPay: canPay, pendingOf: pendingOf,
    resolveSwitch: function (ci) {
      if (!S || !pendingOf(S, 0)) return;
      if (doSwitch(S, S.sides[0], ci, true)) { S.pending[0] = null; forfeitHead(S, 0); afterStep(runQueue(S)); }
    },
    pool: pool, BUDGET: B, EL: EL, version: '1.0.0'
  };
})(typeof window !== 'undefined' ? window : globalThis);
