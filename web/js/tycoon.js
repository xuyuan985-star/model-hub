/* tycoon.js — 星樱商业街物语（二次元挂机模拟经营 × 模型抽卡深度联动主模块）
 * 严格 ES2019，兼容 Android WebView (Chrome 91+) 与 file:///android_asset/。
 */
(function (w) {
  'use strict';

  var C = w.Core, D = w.TycoonData, TS = w.TycoonStage;
  var STORE = 'tycoon.json';
  var doc = w.document;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function randInt(a, b) { return Math.floor(Math.random() * (b - a + 1)) + a; }
  function fmt(n) {
    var v = Number(n) || 0, abs = Math.abs(v), sg = v < 0 ? '-' : '';
    if (abs >= 1e12) return sg + (abs / 1e12).toFixed(2) + '万亿';
    if (abs >= 1e8) return sg + (abs / 1e8).toFixed(2) + '亿';
    if (abs >= 1e4) return sg + (abs / 1e4).toFixed(2) + '万';
    if (abs >= 100) return sg + Math.floor(abs).toLocaleString('zh-CN');
    return Number.isInteger(abs) ? sg + abs : sg + abs.toFixed(1);
  }

  function toast(msg) {
    var el = doc.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2400);
  }

  // ==================== 状态初始化与存档 ====================
  function mkPitch(gps) {
    var tpl = D.PITCHES[Math.floor(Math.random() * D.PITCHES.length)];
    var legit = Math.random() < 0.62;
    var cost = Math.max(300, Math.round(Math.max(10, gps) * 26));
    return {
      title: tpl.title, founder: tpl.founder, sec: tpl.sec,
      legit: legit, inspected: false,
      good: tpl.good, trap: tpl.trap,
      cost: cost, ddCost: Math.max(55, Math.round(cost * 0.16))
    };
  }

  function mkStocks() {
    var out = {}, i, j;
    for (i = 0; i < D.STOCKS.length; i++) {
      var sd = D.STOCKS[i], p = sd.base, h = [];
      for (j = 0; j < 24; j++) {
        p = Math.max(sd.base * 0.45, Math.min(sd.base * 2.2, p + (Math.random() - 0.5) * sd.vol * sd.base * 0.6));
        h.push(Number(p.toFixed(1)));
      }
      out[sd.id] = { price: h[h.length - 1], history: h, shares: 0, avgCost: 0, boughtAt: 0, divTicks: 0 };
    }
    return out;
  }

  function freshState() {
    var shops = {}, i;
    for (i = 0; i < D.SHOPS.length; i++) {
      var sh = D.SHOPS[i];
      shops[sh.id] = { owned: false, level: 0, staffIds: new Array(sh.slots).fill(null), prods: [] };
    }
    var now = Date.now();
    return {
      ver: 3,
      gold: 160,
      diamonds: 0, // 严格仅由彩票与创投产出！
      vouchers: 1, // 开局赠 1 张刮刮乐体验礼券
      intelCards: 1,
      relicBoxes: 0,
      gifts: { g_daifuku: 1, g_ribbon: 0, g_vinyl: 0 },
      prosperity: 0,
      fever: 0,
      feverUntil: 0,

      currentDistrict: 'sakura',
      unlockedDist: { sakura: true, akiba: false, skyline: false },
      upgMode: 1,
      shops: shops,
      cardStars: {}, // modelKey -> 特训星级 (1~5)

      // 首席秘书娘互动与好感
      secKey: '',
      secExp: 0,
      secLv: 1,
      secLineIdx: 0,
      lastAutoTipAt: now,

      // 彩票：九宫格雷达 & 70秒徽章摇奖
      scratchStock: 3,
      nextScratchAt: now + D.SCRATCH_CFG.baseRestockSec * 1000,
      scratch: null,
      lottoRound: 1,
      lottoDrawAt: now + D.LOTTO_CFG.intervalSec * 1000,
      lottoDraft: ['sakura', 'neko', 'whale'],
      lottoPicked: [],
      lottoBet: 0,
      lottoLog: [],

      // 创投：股票 & 路演
      stocks: mkStocks(),
      selStock: 'st_food',
      news: D.STOCK_NEWS[0],
      nextStockAt: now + 2500,
      nextNewsAt: now + 18000,
      pitch: mkPitch(10),
      activePitch: null,
      investLog: [],

      // 远征、奇物与祭典
      activeExps: {}, // expId -> { teamKeys, startAt, endAt }
      expDoneCount: 0,
      relics: {},     // relicId -> starLv (1~5)
      activeFestival: null, // { id, endAt, clicks, goalDone }
      festCdUntil: {},
      festWinCount: 0,

      // 委托与突发事件
      claimedQuests: {},
      streetEvent: null,
      nextEventAt: now + 30000,
      lastTickAt: now
    };
  }

  var S = (function () {
    var raw = C.store.get(STORE, null);
    var f = freshState();
    if (!raw || raw.ver !== 3) return f;
    var k;
    for (k in f) if (raw[k] === undefined) raw[k] = f[k];
    raw.shops = Object.assign({}, f.shops, raw.shops || {});
    for (var i = 0; i < D.SHOPS.length; i++) {
      var sh = D.SHOPS[i], st = raw.shops[sh.id];
      if (!st || !Array.isArray(st.staffIds) || st.staffIds.length !== sh.slots) {
        raw.shops[sh.id] = {
          owned: !!(st && st.owned),
          level: (st && st.level) || 0,
          staffIds: new Array(sh.slots).fill(null).map(function (_, idx) { return (st && st.staffIds && st.staffIds[idx]) || null; }),
          prods: (st && Array.isArray(st.prods)) ? st.prods : []
        };
      }
    }
    return raw;
  })();

  function save() { C.store.set(STORE, S); }

  // ==================== 与 model-hub 抽卡系统 (Game) 数据桥接 ====================
  function getCatalogMap() {
    var map = {}, list = [];
    if (w.Game && w.Game.catalog) {
      var c = w.Game.catalog();
      list = (c && c.list) || [];
      for (var i = 0; i < list.length; i++) map[list[i].key] = list[i];
    }
    return { map: map, list: list };
  }

  function getOwnedCards() {
    var col = (w.Game && w.Game.collectedMap) ? w.Game.collectedMap() : {};
    var cat = getCatalogMap().map;
    var out = [], k;
    var rarRank = { UR: 4, SSR: 3, SR: 2, R: 1 };
    for (k in col) {
      var m = cat[k];
      if (!m) {
        m = { key: k, name: k, creator: col[k] || 'OpenAI', rarity: 'R', score: 30, axes: [40, 50, 50, 50, 40, 50] };
      }
      var wf = TS.resolveCardWaifu(m);
      out.push({
        key: m.key,
        name: m.name,
        creator: m.creator,
        rarity: m.rarity || 'R',
        score: typeof m.score === 'number' ? m.score : 35,
        axes: m.axes || [50, 50, 50, 50, 50, 50],
        waifu: wf,
        stars: S.cardStars[m.key] || 1
      });
    }
    out.sort(function (a, b) {
      return (rarRank[b.rarity] - rarRank[a.rarity]) || (b.stars - a.stars) || (b.score - a.score);
    });
    return out;
  }

  function findCardAssignment(cardKey) {
    var i, sh, idx;
    for (i = 0; i < D.SHOPS.length; i++) {
      sh = D.SHOPS[i];
      idx = S.shops[sh.id].staffIds.indexOf(cardKey);
      if (idx >= 0) return { kind: 'shop', shopId: sh.id, slot: idx, label: sh.name };
    }
    for (var eid in S.activeExps) {
      var ex = S.activeExps[eid];
      if (ex && ex.teamKeys && ex.teamKeys.indexOf(cardKey) >= 0) {
        return { kind: 'exp', expId: eid, label: '远征中' };
      }
    }
    return null;
  }

  // ==================== 镇店奇物与羁绊全局被动汇总 ====================
  function relicBonus(effectType) {
    var tot = 0, i, r, lv;
    for (i = 0; i < D.RELICS.length; i++) {
      r = D.RELICS[i];
      lv = S.relics[r.id] || 0;
      if (lv > 0 && r.effectType === effectType) tot += lv * r.valPerLv;
    }
    return tot;
  }

  function activeFamilyBondBonus(ownedCards) {
    var famCounts = {}, ssrPlus = 0, urCnt = 0, i, c;
    for (i = 0; i < ownedCards.length; i++) {
      c = ownedCards[i];
      famCounts[c.waifu.fam] = (famCounts[c.waifu.fam] || 0) + 1;
      if (c.rarity === 'SSR' || c.rarity === 'UR') ssrPlus++;
      if (c.rarity === 'UR') urCnt++;
    }
    var bonus = 0, activeIds = {};
    for (i = 0; i < D.FAMILY_BONDS.length; i++) {
      var b = D.FAMILY_BONDS[i], ok = true;
      if (b.fams) {
        for (var j = 0; j < b.fams.length; j++) {
          if ((famCounts[b.fams[j]] || 0) < (b.needEach || 1)) { ok = false; break; }
        }
      }
      if (b.minSSRPlus && ssrPlus < b.minSSRPlus) ok = false;
      if (b.minUR && urCnt < b.minUR) ok = false;
      if (ok) { bonus += b.bonusPct; activeIds[b.id] = 1; }
    }
    return { bonus: bonus, activeIds: activeIds };
  }

  // 计算单张模型卡对指定商铺的营收加成与省钱折扣
  function calcCardShopEffect(card, shopDef) {
    if (!card) return { bonus: 0, matched: false, saveDisc: 0 };
    var cb = D.CARD_BALANCE;
    var rar = card.rarity || 'R';
    var base = (cb.rarityBase[rar] || 0.22) + (card.score || 30) * (cb.scoreSlope[rar] || 0.0035);
    var famCfg = D.FAMILIES[card.waifu.fam];
    var matched = !!(famCfg && shopDef && famCfg.specialty === shopDef.cat);
    if (matched) base += cb.specialtyBonus;
    var starMult = 1 + ((card.stars || 1) - 1) * cb.starMultStep;
    var saveAxis = (card.axes && typeof card.axes[3] === 'number') ? card.axes[3] : 50;
    var saveDisc = Math.min(0.14, (saveAxis / 100) * 0.12); // 每名高省钱轴店员可减免最高 12% 升级费
    return { bonus: base * starMult, matched: matched, saveDisc: saveDisc };
  }

  function shopMilestoneMult(lv) {
    var m = 1, i;
    for (i = 0; i < D.MILESTONES.length; i++) {
      if (lv >= D.MILESTONES[i].lv) m *= D.MILESTONES[i].mult;
    }
    return m;
  }

  function getShopBreakdown(shopDef, ownedMap, bondBonus, now) {
    var st = S.shops[shopDef.id];
    if (!st || !st.owned) return { gps: 0, staffRate: 0, saveDisc: 0, msMult: 1 };
    var lvScale = 1 + (st.level - 1) * 0.28;
    var msMult = shopMilestoneMult(st.level);
    var prodMult = 0, i;
    for (i = 0; i < shopDef.products.length; i++) {
      if (st.prods.indexOf(shopDef.products[i].id) >= 0) prodMult += shopDef.products[i].mult;
    }
    var staffRate = 0, saveDisc = relicBonus('upg_discount');
    for (i = 0; i < st.staffIds.length; i++) {
      var ck = st.staffIds[i];
      if (ck && ownedMap[ck]) {
        var ef = calcCardShopEffect(ownedMap[ck], shopDef);
        staffRate += ef.bonus;
        saveDisc += ef.saveDisc;
      }
    }
    saveDisc = Math.min(0.45, saveDisc);

    var catRelic = relicBonus('cat_' + shopDef.cat);
    var globalRelic = relicBonus('global_gps');
    var secBonus = (S.secLv - 1) * 0.08;
    var feverMult = (S.feverUntil > now) ? 2.5 : 1;
    var festMult = 1;
    if (S.activeFestival && S.activeFestival.endAt > now) {
      var fd = D.FESTIVALS.filter(function (f) { return f.id === S.activeFestival.id; })[0];
      if (fd && fd.targetCats.indexOf(shopDef.cat) >= 0) {
        festMult = fd.mult + relicBonus('fest_mult');
      }
    }

    var gps = shopDef.baseGps * lvScale * msMult * (1 + prodMult) * (1 + staffRate) *
      (1 + bondBonus + globalRelic + catRelic + secBonus) * feverMult * festMult;
    return { gps: gps, staffRate: staffRate, saveDisc: saveDisc, msMult: msMult };
  }

  function getTotalGps(now) {
    now = now || Date.now();
    var cards = getOwnedCards(), cmap = {}, i;
    for (i = 0; i < cards.length; i++) cmap[cards[i].key] = cards[i];
    var bb = activeFamilyBondBonus(cards).bonus;
    var sum = 0;
    for (i = 0; i < D.SHOPS.length; i++) {
      sum += getShopBreakdown(D.SHOPS[i], cmap, bb, now).gps;
    }
    return sum;
  }

  function getUpgradePlan(shopDef, ownedMap) {
    var st = S.shops[shopDef.id];
    if (!st || !st.owned) return { count: 0, cost: 0 };
    var disc = getShopBreakdown(shopDef, ownedMap, 0, Date.now()).saveDisc;
    var mode = S.upgMode;
    var maxSteps = mode === 1 ? 1 : mode === 10 ? 10 : 80;
    var lv = st.level, tot = 0, cnt = 0, i;
    for (i = 0; i < maxSteps; i++) {
      var stepCost = Math.max(10, Math.round(shopDef.upgBase * Math.pow(shopDef.upgGrow, Math.max(0, lv - 1)) * (1 - disc)));
      if (mode === 'max' && cnt > 0 && tot + stepCost > S.gold) break;
      tot += stepCost; lv++; cnt++;
      if (mode === 'max' && tot > S.gold) return { count: 1, cost: stepCost };
    }
    return { count: cnt, cost: tot };
  }

  function addFever(val) {
    var now = Date.now();
    if (S.feverUntil > now) return false;
    S.fever = Math.min(100, S.fever + val);
    if (S.fever >= 100) {
      S.fever = 0;
      var dur = 25 + relicBonus('fever_dur');
      S.feverUntil = now + dur * 1000;
      return true;
    }
    return false;
  }

  // ==================== 经济与后台 Tick ====================
  function scratchRestockSec() {
    return Math.max(14, D.SCRATCH_CFG.baseRestockSec - relicBonus('scratch_cd'));
  }
  function stockProfitThreshold() {
    return Math.max(0.04, 0.08 - relicBonus('stock_threshold'));
  }

  function fmtAway(sec) {
    if (sec < 60) return sec + ' 秒';
    var m = Math.floor(sec / 60), s = sec % 60;
    if (m < 60) return m + ' 分 ' + (s ? s + ' 秒' : '');
    var h = Math.floor(m / 60), rm = m % 60;
    return h + ' 小时 ' + rm + ' 分';
  }

  // 统一后台/切屏/锁屏/离线满速结算（支持最长 24 小时，奇物【女仆长的银怀表】每星再+12小时且提升效率！）
  function settleBackgroundTime(now, showReport) {
    now = now || Date.now();
    var rawSec = Math.floor((now - (S.lastTickAt || now)) / 1000);
    if (rawSec < 2) {
      S.lastTickAt = now;
      return null;
    }
    var watchLv = (S.relics && S.relics.r_watch) || 0;
    var maxHours = 24 + watchLv * 12;
    var awaySec = Math.min(maxHours * 3600, rawSec);

    var gps = getTotalGps(now);
    var eff = 1.0 + relicBonus('offline_cap'); // 基础即 100% 满速无折损！
    var offGold = Math.round(gps * awaySec * eff);
    if (S.secLv >= 3 && gps > 0) {
      offGold += Math.round(Math.floor(awaySec / 10) * gps * 1.5);
    }
    if (offGold > 0) S.gold += offGold;

    // 刮刮乐库存离线自动补货
    var rSec = scratchRestockSec();
    var refilled = 0;
    if (S.scratchStock < D.SCRATCH_CFG.maxStock) {
      var canAdd = Math.floor(awaySec / rSec);
      if (canAdd > 0) {
        refilled = Math.min(D.SCRATCH_CFG.maxStock - S.scratchStock, canAdd);
        S.scratchStock += refilled;
        S.nextScratchAt = now + rSec * 1000;
      }
    }

    // 离线盈利股票股东分红（严格来自投资收益，单次离线封顶 20 💎）
    var offDia = 0;
    if (awaySec >= 120) {
      var th = stockProfitThreshold(), si;
      for (si = 0; si < D.STOCKS.length; si++) {
        var sd = D.STOCKS[si], mst = S.stocks[sd.id];
        if (mst && mst.shares > 0 && mst.price >= mst.avgCost * (1 + th * 0.5)) {
          if (mst.shares * mst.avgCost >= Math.max(80, gps * 3)) {
            offDia += Math.min(10, Math.floor(awaySec / 180));
          }
        }
      }
      if (offDia > 20) offDia = 20;
      if (offDia > 0) {
        S.diamonds += offDia;
        S.investLog.unshift('🌙 离线盈利持仓股东分红：+' + offDia + ' 💎');
        if (S.investLog.length > 10) S.investLog.pop();
      }
    }

    // 检查已完成的远征与路演孵化
    var doneExps = 0, eid;
    for (eid in S.activeExps) {
      if (S.activeExps[eid] && now >= S.activeExps[eid].endAt) doneExps++;
    }
    var pitchDone = !!(S.activePitch && now >= S.activePitch.endAt);

    S.lastTickAt = now;
    save();

    var report = { awaySec: awaySec, offGold: offGold, offDia: offDia, refilled: refilled, doneExps: doneExps, pitchDone: pitchDone, effPct: Math.round(eff * 100), maxHours: maxHours };
    if (showReport && awaySec >= 15 && (offGold > 0 || offDia > 0 || refilled > 0 || doneExps > 0 || pitchDone)) {
      var extras = [];
      if (offDia > 0) extras.push('💎 盈利持股股东分红 +' + offDia + ' 星钻');
      if (refilled > 0) extras.push('🎫 刮刮乐自动补货 +' + refilled + ' 张');
      if (doneExps > 0) extras.push('🛵 ' + doneExps + ' 支远征小队已满载归来！');
      if (pitchDone) extras.push('🚀 创投路演项目已孵化完毕可结算！');
      showModal(
        '<div class="ty-sec-title"><span>🌙 秘书娘的后台/离线收益账本</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
        '<p style="margin:0;font-size:13px;line-height:1.5;">“店长欢迎回来♡ 后台挂机的 <b>' + esc(fmtAway(awaySec)) + '</b> 里，商业街按 <b>' + report.effPct + '% 满速</b>运转（最长支持离线 ' + maxHours + ' 小时）！”</p>' +
        (offGold > 0 ? '<div style="font-size:20px;font-weight:900;color:#fde047;text-align:center;padding:8px 0;">🪙 后台进账 +' + fmt(offGold) + ' 金币</div>' : '') +
        (extras.length ? '<div style="background:#141730;border-radius:10px;padding:8px 10px;font-size:12px;color:#cbd5e1;line-height:1.6;">' + extras.map(esc).join('<br>') + '</div>' : '') +
        '<button class="ty-btn pink" data-ty="m-close">开心收下全部收益！</button>'
      );
    }
    return report;
  }

  function tick() {
    // 关键：未打开商业街或 App 在后台/息屏时绝不覆盖 S.lastTickAt，确保 100% 离线/后台时间完整累计！
    if (!opened || doc.hidden) return;
    var now = Date.now();
    if (now - (S.lastTickAt || now) >= 15000) {
      settleBackgroundTime(now, true);
      renderHeader();
      renderBody();
      return;
    }
    var dt = Math.max(0, (now - S.lastTickAt) / 1000);
    S.lastTickAt = now;

    var gps = getTotalGps(now);
    if (gps > 0 && dt > 0) S.gold += gps * dt;

    // 首席秘书 Lv.3+ 特权：每 10 秒自动巡店收一次小费！
    if (S.secLv >= 3 && gps > 0 && now - (S.lastAutoTipAt || 0) >= 10000) {
      S.lastAutoTipAt = now;
      S.gold += gps * 1.5;
    }

    // 刮刮乐补货
    var rSec = scratchRestockSec();
    if (S.scratchStock < D.SCRATCH_CFG.maxStock && now >= S.nextScratchAt) {
      S.scratchStock += 1;
      S.nextScratchAt = now + rSec * 1000;
    } else if (S.scratchStock >= D.SCRATCH_CFG.maxStock) {
      S.nextScratchAt = now + rSec * 1000;
    }

    // 70秒徽章摇奖机开奖
    if (now >= S.lottoDrawAt) {
      var pool = D.LOTTO_EMBLEMS.slice(), drawn = [], di;
      for (di = 0; di < 3; di++) {
        var rIdx = Math.floor(Math.random() * pool.length);
        drawn.push(pool.splice(rIdx, 1)[0]);
      }
      if (S.lottoPicked && S.lottoPicked.length === 3) {
        var hits = S.lottoPicked.filter(function (id) {
          return drawn.some(function (x) { return x.id === id; });
        }).length;
        var tier = D.LOTTO_CFG.tiers[hits];
        var gWin = Math.round(S.lottoBet * tier.goldMult);
        var dWin = tier.dia;
        S.gold += gWin; S.diamonds += dWin;
        var msg = '🎰 第#' + S.lottoRound + '期开奖 [' + drawn.map(function (x) { return x.icon; }).join('') + ']：' + tier.label + ' (+' + dWin + '💎)';
        S.lottoLog.unshift(msg);
        if (S.lottoLog.length > 10) S.lottoLog.pop();
        S.lottoPicked = []; S.lottoBet = 0;
        if (opened) { toast(msg); renderBody(); }
      }
      S.lottoRound += 1;
      S.lottoDrawAt = now + D.LOTTO_CFG.intervalSec * 1000;
    }

    // 股票波动 & 股东钻石分红
    if (now >= S.nextStockAt) {
      S.nextStockAt = now + 2500;
      var th = stockProfitThreshold();
      for (var si = 0; si < D.STOCKS.length; si++) {
        var sd = D.STOCKS[si], mst = S.stocks[sd.id];
        var bias = (S.news && S.news.stockId === sd.id) ? S.news.bias : 0;
        var rev = ((sd.base - mst.price) / sd.base) * 0.08;
        var shock = (Math.random() - 0.5) * 2 * sd.vol + bias * 0.34 + rev;
        mst.price = Number(Math.max(sd.base * 0.35, Math.min(sd.base * 2.8, mst.price * (1 + shock))).toFixed(1));
        mst.history.push(mst.price);
        if (mst.history.length > 26) mst.history.shift();

        if (mst.shares > 0 && mst.price >= mst.avgCost * (1 + th * 0.7)) {
          mst.divTicks = (mst.divTicks || 0) + 1;
          if (mst.divTicks >= 16) {
            mst.divTicks = 0;
            if (mst.shares * mst.avgCost >= Math.max(100, gps * 4)) {
              var dd = randInt(2, 4);
              S.diamonds += dd;
              var dmsg = '💼 【' + sd.name + '】盈利持仓股东红利：+' + dd + ' 💎';
              S.investLog.unshift(dmsg);
              if (S.investLog.length > 10) S.investLog.pop();
              if (opened) toast(dmsg);
            }
          }
        }
      }
      if (opened && curTab === 'invest') renderBody();
    }

    if (now >= S.nextNewsAt) {
      S.nextNewsAt = now + randInt(17, 25) * 1000;
      S.news = D.STOCK_NEWS[Math.floor(Math.random() * D.STOCK_NEWS.length)];
      if (opened && curTab === 'invest') renderBody();
    }

    // 随机街区事件
    var anyShop = D.SHOPS.some(function (x) { return S.shops[x.id] && S.shops[x.id].owned; });
    if (anyShop && !S.streetEvent && now >= S.nextEventAt) {
      S.streetEvent = D.STREET_EVENTS[Math.floor(Math.random() * D.STREET_EVENTS.length)];
      if (opened) { toast('📸 街区突发互动：' + S.streetEvent.title); renderHeader(); }
    }

    if (opened) patchTop();
  }

  setInterval(tick, 300);
  setInterval(function () { if (opened) save(); }, 7000);

  // ==================== UI 图层与渲染 ====================
  var opened = false, layer = null, modalOpen = false, curTab = 'shops';
  var stage = TS.createStage();
  var expDraftTeam = []; // 远征选人暂存

  function getSecretaryCard(ownedCards) {
    var i;
    if (S.secKey) {
      for (i = 0; i < ownedCards.length; i++) if (ownedCards[i].key === S.secKey) return ownedCards[i];
    }
    if (ownedCards.length) {
      S.secKey = ownedCards[0].key;
      return ownedCards[0];
    }
    return {
      key: '__guest',
      name: '见习秘书 · 星语猫姬',
      rarity: 'SSR',
      waifu: { fam: 'Gemini', pxFile: 'gemini-SSR-01', skinName: '双星占卜师', famTitle: '星语猫姬' }
    };
  }

  function ensureLayer() {
    if (layer) return;
    layer = doc.createElement('div');
    layer.id = 'tycoonLayer';
    layer.hidden = true;
    layer.innerHTML =
      '<header class="ty-top">' +
        '<div class="ty-top-row1">' +
          '<div class="ty-title-box"><span class="ty-logo-tag">商店街物語</span><span class="ty-title-txt">星樱商业街</span></div>' +
          '<div style="display:flex;gap:6px;">' +
            '<button class="ty-back-btn" data-ty="goto-gacha">🎴去撕包</button>' +
            '<button class="ty-back-btn" data-ty="close">✕ 返回</button>' +
          '</div>' +
        '</div>' +
        '<div class="ty-res-grid">' +
          '<div class="ty-pill gold"><small>🪙 金币</small><b id="tyGold">0</b></div>' +
          '<div class="ty-pill gps"><small>⚡ 每秒营收</small><b id="tyGps">+0/s</b></div>' +
          '<div class="ty-pill dia"><small>💎 星钻(彩票/创投)</small><b id="tyDia">0</b></div>' +
          '<div class="ty-pill fev"><small id="tyFevTxt">🔥 热力 0%</small><div class="ty-fev-bar"><div id="tyFevBar" class="ty-fev-fill"></div></div></div>' +
        '</div>' +
      '</header>' +
      '<div class="ty-scroll" id="tyScroll">' +
        '<div id="tyHeaderArea"></div>' +
        '<div id="tyBodyArea"></div>' +
      '</div>' +
      '<nav class="ty-nav" id="tyNav">' +
        '<button class="ty-nav-btn on" data-ty-tab="shops"><i>🏪</i><span>商业街</span></button>' +
        '<button class="ty-nav-btn" data-ty-tab="lottery"><i>🎟️</i><span>彩票屋</span></button>' +
        '<button class="ty-nav-btn" data-ty-tab="invest"><i>📈</i><span>创投所</span></button>' +
        '<button class="ty-nav-btn" data-ty-tab="exp"><i>🛵</i><span>远征奇物</span><em class="ty-dot" id="tyDotExp" hidden></em></button>' +
        '<button class="ty-nav-btn" data-ty-tab="agency"><i>✨</i><span>事务所</span><em class="ty-dot" id="tyDotAg" hidden></em></button>' +
        '<button class="ty-nav-btn" data-ty-tab="quests"><i>📋</i><span>委托室</span><em class="ty-dot" id="tyDotQu" hidden></em></button>' +
      '</nav>' +
      '<div class="ty-modal-mask" id="tyModalMask" hidden><div class="ty-modal" id="tyModalBox"></div></div>';
    doc.body.appendChild(layer);
    layer.addEventListener('click', onLayerClick);
  }

  function patchTop() {
    var gEl = doc.getElementById('tyGold');
    if (!gEl) return;
    var now = Date.now(), gps = getTotalGps(now);
    gEl.textContent = fmt(Math.floor(S.gold));
    doc.getElementById('tyGps').textContent = '+' + fmt(gps) + '/s';
    doc.getElementById('tyDia').textContent = fmt(S.diamonds);

    var fTxt = doc.getElementById('tyFevTxt'), fBar = doc.getElementById('tyFevBar');
    if (S.feverUntil > now) {
      fTxt.textContent = '🔥FEVER ' + Math.ceil((S.feverUntil - now) / 1000) + 's';
      fBar.style.width = '100%';
    } else {
      fTxt.textContent = '🔥 热力 ' + Math.floor(S.fever) + '%';
      fBar.style.width = Math.min(100, S.fever) + '%';
    }

    // 小红点提示
    var expReady = 0, eid;
    for (eid in S.activeExps) if (now >= S.activeExps[eid].endAt) expReady++;
    var dExp = doc.getElementById('tyDotExp');
    if (dExp) { dExp.hidden = !(expReady > 0 || S.relicBoxes > 0); dExp.textContent = expReady + S.relicBoxes; }

    var pks = (w.Game && w.Game.packCounts) ? w.Game.packCounts() : { basic: 0 };
    var totPacks = (pks.basic || 0) + (pks.sr || 0) + (pks.ssr || 0) + (pks.ur || 0);
    var dAg = doc.getElementById('tyDotAg');
    if (dAg) { dAg.hidden = !(totPacks > 0); dAg.textContent = totPacks > 99 ? '99+' : totPacks; }

    var qReady = D.QUESTS.filter(function (q) { return !S.claimedQuests[q.id] && questProg(q) >= q.need; }).length;
    var dQu = doc.getElementById('tyDotQu');
    if (dQu) { dQu.hidden = !qReady; dQu.textContent = qReady; }
  }

  function renderHeader() {
    var box = doc.getElementById('tyHeaderArea');
    if (!box) return;
    var cards = getOwnedCards();
    var sec = getSecretaryCard(cards);
    var fam = D.FAMILIES[sec.waifu.fam] || D.FAMILIES.Gemini;
    var line = fam.lines[(S.secLineIdx || 0) % fam.lines.length];
    var pks = (w.Game && w.Game.packCounts) ? w.Game.packCounts() : { basic: 0 };
    var now = Date.now();
    var fest = (S.activeFestival && S.activeFestival.endAt > now) ? S.activeFestival : null;

    var secHtml =
      '<div class="ty-sec-card">' +
        '<div class="ty-sec-avatar-wrap rar-' + esc(sec.rarity) + '" data-ty="touch-sec" title="点击与秘书娘互动">' +
          '<img src="' + esc(TS.pxUrl(sec.waifu.pxFile)) + '" alt="">' +
          '<span class="ty-sec-heart">♥ Lv.' + S.secLv + '</span>' +
        '</div>' +
        '<div class="ty-sec-body">' +
          '<div class="ty-sec-hd">' +
            '<span class="ty-sec-name">[' + esc(sec.waifu.famTitle) + '] ' + esc(sec.waifu.skinName) + '</span>' +
            '<span class="ty-tag">营收光环 +' + ((S.secLv - 1) * 8) + '%</span>' +
          '</div>' +
          '<div class="ty-bubble">' + esc(line) + '</div>' +
          '<div class="ty-sec-btns">' +
            '<button class="ty-btn sm pink" data-ty="touch-sec">💗 摸头互动</button>' +
            '<button class="ty-btn sm gold" data-ty="gift-modal">🎁 赠礼</button>' +
            (cards.length > 1 ? '<button class="ty-btn sm" data-ty="pick-sec">🔄 换秘书</button>' : '') +
            (!cards.length && (pks.basic || 0) > 0 ? '<button class="ty-btn sm cyan" data-ty="quick-open3">✨ 拆3包免费新手卡!</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>';

    var distChips = D.DISTRICTS.map(function (d) {
      var ul = S.unlockedDist[d.id];
      return '<button class="ty-dist-chip' + (S.currentDistrict === d.id ? ' on' : '') + '" data-ty="sel-dist" data-id="' + d.id + '">' +
        (ul ? '🌸 ' : '🔒 ') + esc(d.name) + '</button>';
    }).join('');

    var evHtml = S.streetEvent
      ? '<div class="ty-event-strip"><span>' + S.streetEvent.icon + ' 突发：' + esc(S.streetEvent.title) + '</span>' +
          '<button class="ty-btn sm gold" data-ty="event-modal">立即抉择</button></div>'
      : '';

    var festStrip = '';
    if (fest) {
      var fd = D.FESTIVALS.filter(function (x) { return x.id === fest.id; })[0];
      festStrip = '<div class="ty-event-strip" style="background:linear-gradient(90deg,#db2777,#7c3aed);">' +
        '<span>' + fd.icon + ' 祭典狂欢中 (' + Math.ceil((fest.endAt - now) / 1000) + 's) · 评委考核点击 ' + fest.clicks + '/' + fd.goalClicks + '</span>' +
        '<span class="ty-tag">' + (fest.goalDone ? '🏆金奖已达成!' : '猛戳街景商铺!') + '</span></div>';
    }

    var stageHtml =
      '<div class="ty-stage-card" style="margin-top:8px;">' +
        '<div class="ty-dist-bar">' + distChips + '</div>' +
        evHtml + festStrip +
        '<div class="ty-canvas-wrap"><canvas id="tyStreetCanvas" width="780" height="192"></canvas></div>' +
        '<div class="ty-stage-foot">' +
          '<span>🌙 支持切后台/锁屏/关App 100%满速挂机 · 点店铺收小费</span>' +
          '<span>看板娘：' + cards.length + ' 人</span>' +
        '</div>' +
      '</div>';

    box.innerHTML = secHtml + stageHtml;
    var cvs = doc.getElementById('tyStreetCanvas');
    if (cvs) {
      stage.mount(cvs, function () { return S; });
      cvs.onclick = onCanvasTap;
    }
  }

  function onCanvasTap(e) {
    var hit = stage.hitShop(e.clientX, e.clientY, S.currentDistrict);
    if (!hit) return;
    var sh = hit.shop, st = S.shops[sh.id];
    if (!st.owned) {
      toast('【' + sh.name + '】待开业，需 ' + fmt(sh.buyCost) + ' 金币');
      return;
    }
    var gps = Math.max(2, getTotalGps(Date.now()));
    var tipMult = 0.38 * (1 + relicBonus('tip_mult'));
    var crit = Math.random() < 0.18;
    var gain = Math.max(2, Math.round(gps * tipMult * (crit ? 2.5 : 1)));
    S.gold += gain;
    var fevOn = addFever(2.5);
    stage.spawnFloater(hit.x + hit.w / 2, hit.y + 28, (crit ? '暴击! +' : '+') + fmt(gain) + '🪙', crit ? '#f472b6' : '#fde047');

    // 祭典评委考核计数
    var now = Date.now();
    if (S.activeFestival && S.activeFestival.endAt > now && !S.activeFestival.goalDone) {
      S.activeFestival.clicks += 1;
      var fd = D.FESTIVALS.filter(function (x) { return x.id === S.activeFestival.id; })[0];
      if (fd && S.activeFestival.clicks >= fd.goalClicks) {
        S.activeFestival.goalDone = true;
        S.festWinCount = (S.festWinCount || 0) + 1;
        S.relicBoxes += (fd.id === 'f_cyber' ? 2 : 1);
        S.gifts.g_daifuku = (S.gifts.g_daifuku || 0) + 1;
        if (fd.id === 'f_acg') S.vouchers += 1;
        if (fd.id === 'f_cyber') S.intelCards += 1;
        toast('🏆 达成评委【' + fd.judge + '】考核！荣获奇物盲盒与好感伴手礼！');
      }
      renderHeader();
    }
    if (fevOn) toast('🔥 全街热力满100%！开启 ×2.5倍 FEVER 狂欢时刻！');
    patchTop();
  }

  // ==================== 六大子页面内容渲染 ====================
  function renderBody() {
    var area = doc.getElementById('tyBodyArea');
    if (!area) return;
    var btns = layer.querySelectorAll('[data-ty-tab]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('on', btns[i].getAttribute('data-ty-tab') === curTab);
    }
    if (curTab === 'shops') area.innerHTML = htmlShops();
    else if (curTab === 'lottery') area.innerHTML = htmlLottery();
    else if (curTab === 'invest') {
      area.innerHTML = htmlInvest();
      var scvs = doc.getElementById('tyStockCanvas');
      var sdef = D.STOCKS.filter(function (x) { return x.id === S.selStock; })[0] || D.STOCKS[0];
      TS.drawStockChart(scvs, sdef, S.stocks[sdef.id], stockProfitThreshold());
    }
    else if (curTab === 'exp') area.innerHTML = htmlExpRelics();
    else if (curTab === 'agency') area.innerHTML = htmlAgency();
    else if (curTab === 'quests') area.innerHTML = htmlQuests();
    patchTop();
  }

  // 1) 商业街商铺 + 主题祭典企划
  function htmlShops() {
    var cards = getOwnedCards(), cmap = {}, i;
    for (i = 0; i < cards.length; i++) cmap[cards[i].key] = cards[i];
    var bb = activeFamilyBondBonus(cards).bonus;
    var dist = D.DISTRICTS.filter(function (d) { return d.id === S.currentDistrict; })[0] || D.DISTRICTS[0];
    var ul = S.unlockedDist[dist.id];
    var now = Date.now();

    var h = '<div class="ty-sec-title"><span>🎪 商业街主题祭典企划</span><span class="ty-tag">限时×3爆发 & 评委金奖</span></div>';
    h += '<div class="ty-card"><div style="display:flex;gap:6px;overflow-x:auto;">';
    for (i = 0; i < D.FESTIVALS.length; i++) {
      var f = D.FESTIVALS[i];
      var cdLeft = Math.max(0, Math.ceil(((S.festCdUntil[f.id] || 0) - now) / 1000));
      var fCost = Math.max(180, Math.round(Math.max(5, getTotalGps(now)) * f.costGpsSec));
      var running = S.activeFestival && S.activeFestival.endAt > now;
      h += '<div style="min-width:210px;background:#151833;border:1px solid #3f4880;border-radius:11px;padding:8px;display:flex;flex-direction:column;gap:5px;">' +
        '<b style="font-size:12.5px;">' + f.icon + ' ' + esc(f.name) + '</b>' +
        '<small style="font-size:10.5px;color:#94a3b8;line-height:1.35;">' + esc(f.desc) + '</small>' +
        '<button class="ty-btn sm pink" data-ty="start-fest" data-id="' + f.id + '"' + ((running || cdLeft > 0 || S.gold < fCost) ? ' disabled' : '') + '>' +
          (running ? '祭典进行中' : cdLeft > 0 ? ('筹备冷却 ' + cdLeft + 's') : ('举办 (' + fmt(fCost) + '金)')) +
        '</button></div>';
    }
    h += '</div></div>';

    h += '<div class="ty-sec-title"><span>🏪 ' + esc(dist.name) + ' · 店铺列表</span>' +
      '<div style="display:flex;gap:4px;">' +
        [1, 10, 'max'].map(function (m) {
          return '<button class="ty-btn sm' + (S.upgMode === m ? ' gold' : '') + '" data-ty="upg-mode" data-m="' + m + '">' + (m === 'max' ? 'MAX' : '×' + m) + '</button>';
        }).join('') +
      '</div></div>';

    if (!ul) {
      var dIdx = D.DISTRICTS.indexOf(dist);
      var prevD = D.DISTRICTS[dIdx - 1];
      var prevCnt = D.SHOPS.filter(function (s) { return s.district === prevD.id && S.shops[s.id].owned; }).length;
      var canUl = prevCnt >= dist.reqPrev && S.gold >= dist.unlockCost;
      h += '<div class="ty-card" style="text-align:center;border-color:#ff758f;padding:18px 12px;">' +
        '<b>🔒 ' + esc(dist.name) + ' 尚未解锁</b>' +
        '<small style="color:#cbd5e1;">需在【' + esc(prevD.name) + '】开业满 ' + dist.reqPrev + ' 家（当前 ' + prevCnt + ' 家）并投入 ' + fmt(dist.unlockCost) + ' 金币开发许可费</small>' +
        '<button class="ty-btn pink" data-ty="unlock-dist" data-id="' + dist.id + '"' + (canUl ? '' : ' disabled') + '>🎊 开拓新商业街区 (' + fmt(dist.unlockCost) + '金)</button></div>';
    }

    var dShops = D.SHOPS.filter(function (s) { return s.district === dist.id; });
    for (i = 0; i < dShops.length; i++) {
      var sh = dShops[i], st = S.shops[sh.id];
      var bd = getShopBreakdown(sh, cmap, bb, now);
      var plan = getUpgradePlan(sh, cmap);
      var nextMs = D.MILESTONES.filter(function (ms) { return st.level < ms.lv; })[0];

      h += '<div class="ty-card">' +
        '<div class="ty-shop-hd">' +
          '<div class="ty-shop-ava" style="background:' + sh.roof + '33;border-color:' + sh.roof + '"><img src="' + esc(TS.pxUrl(sh.showcasePx)) + '" alt=""></div>' +
          '<div style="flex:1;min-width:0;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;">' +
              '<b style="font-size:14px;">' + esc(sh.name) + '</b>' +
              '<span class="ty-tag">' + (st.owned ? 'Lv.' + st.level : '待盘下') + ' · ' + esc(sh.catLabel) + '</span>' +
            '</div>' +
            '<div style="font-size:11px;color:#94a3b8;margin:2px 0;">' + esc(sh.sub) + '</div>' +
            '<div style="font-size:12.5px;color:#4ade80;font-weight:700;">' +
              (st.owned
                ? '⚡ +' + fmt(bd.gps) + '/秒' + (bd.saveDisc > 0.01 ? ' <small style="color:#38bdf8;">(省钱-' + Math.round(bd.saveDisc * 100) + '%)</small>' : '')
                : '<span style="color:#cbd5e1;font-weight:400;">基础 +' + fmt(sh.baseGps) + '/秒 · ' + sh.slots + '名看板娘槽</span>') +
            '</div>' +
          '</div>' +
        '</div>';

      if (st.owned) {
        if (nextMs) {
          h += '<div style="font-size:11px;background:#141730;padding:4px 8px;border-radius:7px;display:flex;justify-content:space-between;color:#fde047;">' +
            '<span>🎯 下档里程碑：Lv.' + nextMs.lv + ' ' + esc(nextMs.label) + '</span><span>' + st.level + '/' + nextMs.lv + '</span></div>';
        }
        // 招牌品研发
        h += '<div style="display:flex;gap:6px;flex-wrap:wrap;">' + sh.products.map(function (p) {
          var done = st.prods.indexOf(p.id) >= 0;
          var canP = !done && st.level >= p.lv && S.gold >= p.cost;
          return '<button class="ty-btn sm' + (done ? ' green' : '') + '" data-ty="buy-prod" data-sh="' + sh.id + '" data-p="' + p.id + '"' + (done || !canP ? ' disabled' : '') + '>' +
            (done ? '✅ ' + esc(p.name) : '🍽️ ' + esc(p.name) + '(Lv.' + p.lv + '·' + fmt(p.cost) + '金)') + '</button>';
        }).join('') + '</div>';

        // 看板娘槽位
        h += '<div class="ty-slots">' + st.staffIds.map(function (ck, sIdx) {
          var cObj = ck ? cmap[ck] : null;
          if (!cObj) {
            return '<button class="ty-slot" data-ty="assign-modal" data-sh="' + sh.id + '" data-sl="' + sIdx + '"><span>＋ 派遣看板娘</span></button>';
          }
          var ef = calcCardShopEffect(cObj, sh);
          return '<button class="ty-slot filled' + (ef.matched ? ' match' : '') + '" data-ty="assign-modal" data-sh="' + sh.id + '" data-sl="' + sIdx + '">' +
            '<img src="' + esc(TS.pxUrl(cObj.waifu.pxFile)) + '" alt="">' +
            '<div style="min-width:0;"><div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' +
              '<span class="ty-rar ' + cObj.rarity + '">' + cObj.rarity + '</span> ' + esc(cObj.waifu.skinName) + '</div>' +
              '<div style="color:#4ade80;font-size:10.5px;">+' + Math.round(ef.bonus * 100) + '%' + (ef.matched ? ' ♥专精' : '') + ' · ' + cObj.stars + '★</div></div></button>';
        }).join('') + '</div>';

        h += '<button class="ty-btn gold" data-ty="upg-shop" data-sh="' + sh.id + '"' + (S.gold >= plan.cost ? '' : ' disabled') + '>' +
          '⬆️ 升级 +' + plan.count + ' 级 (' + fmt(plan.cost) + ' 金币)</button>';
      } else {
        h += '<button class="ty-btn green" data-ty="buy-shop" data-sh="' + sh.id + '"' + (ul && S.gold >= sh.buyCost ? '' : ' disabled') + '>' +
          '🔑 盘下店铺盛大开业 (' + fmt(sh.buyCost) + ' 金币)</button>';
      }
      h += '</div>';
    }
    return h;
  }

  // 2) 幸运彩票屋（星钻来源①）
  function htmlLottery() {
    var now = Date.now();
    var rawGps = Math.max(4, getTotalGps(now) / (S.feverUntil > now ? 2.5 : 1));
    var tCost = Math.max(D.SCRATCH_CFG.baseCost, Math.round(rawGps * D.SCRATCH_CFG.gpsCostMult));
    var rLeft = Math.max(0, Math.ceil((S.nextScratchAt - now) / 1000));
    var sc = S.scratch;

    var h = '<div class="ty-sec-title"><span>📡 九宫格雷达探宝 (星钻途径①)</span>' +
      '<span class="ty-tag">库存 ' + S.scratchStock + '/' + D.SCRATCH_CFG.maxStock + (S.scratchStock < D.SCRATCH_CFG.maxStock ? ' (' + rLeft + 's)' : '') + ' · 礼券 ' + S.vouchers + '</span></div>';
    h += '<div class="ty-card">' +
      '<small style="color:#cbd5e1;font-size:11.5px;line-height:1.45;">9格含 <b>3处星钻 + 1枚×2增幅符 + 2处金币 + 3处陷阱</b>。任选3格刮开，每格提示<b>十字相邻高价值目标(💎/⚡)数</b>！3刮后可稳健落袋，或加钱搏第4刮(踩雷减半)！</small>';

    if (!sc || sc.settled) {
      h += '<div style="display:flex;gap:6px;">' +
        '<button class="ty-btn cyan" style="flex:1;" data-ty="new-scratch" data-v="0"' + (S.scratchStock > 0 && S.gold >= tCost ? '' : ' disabled') + '>🎫 买探宝卡 (' + fmt(tCost) + '金)</button>' +
        (S.vouchers > 0 ? '<button class="ty-btn pink" data-ty="new-scratch" data-v="1">🎟️ 用礼券免费刮 (' + S.vouchers + ')</button>' : '') +
      '</div>';
    }
    if (sc) {
      h += '<div style="display:flex;justify-content:space-between;font-size:12px;background:#131630;padding:6px 10px;border-radius:8px;">' +
        '<span>当前累计：<b style="color:#38bdf8;">' + (sc.dia * sc.mult) + ' 💎</b> · <b style="color:#fde047;">' + fmt(sc.gold * sc.mult) + ' 金</b>' + (sc.mult > 1 ? ' <em style="color:#f472b6;">(×2!)</em>' : '') + '</span>' +
        '<span>剩余步数：<b>' + (sc.max - sc.used) + '</b></span></div>';
      h += '<div class="ty-radar-grid">' + sc.cells.map(function (c, idx) {
        if (!c.rev && !sc.settled) {
          return '<button class="ty-rcell" data-ty="pick-cell" data-i="' + idx + '"' + (sc.used < sc.max ? '' : ' disabled') + '><span>❔</span><small style="font-size:10px;color:#94a3b8;">#' + (idx + 1) + '</small></button>';
        }
        var cls = (c.t === 'dia') ? 'dia' : (c.t === 'mult') ? 'mult' : (c.t === 'gold') ? 'gold' : 'bomb';
        var txt = (c.t === 'dia') ? ('💎+' + c.d) : (c.t === 'mult') ? '⚡×2翻倍' : (c.t === 'gold') ? ('🪙+' + fmt(c.g)) : '💣陷阱';
        return '<div class="ty-rcell rev ' + cls + '" style="' + (!c.rev && sc.settled ? 'opacity:0.42;' : '') + '">' +
          '<span>' + txt + '</span><span class="ty-clue">📡邻' + c.radar + '个💎/⚡</span></div>';
      }).join('') + '</div>';

      if (!sc.settled && sc.used === 3 && !sc.risk) {
        h += '<div style="display:flex;gap:6px;">' +
          '<button class="ty-btn green" style="flex:1;" data-ty="settle-sc">💰 见好就收落袋</button>' +
          '<button class="ty-btn pink" style="flex:1;" data-ty="risk-sc"' + (S.gold >= sc.exCost ? '' : ' disabled') + '>🔥 搏第4刮(' + fmt(sc.exCost) + '金)</button></div>';
      }
    }
    h += '</div>';

    // 70秒徽章摇奖机
    var lCost = Math.max(D.LOTTO_CFG.baseCost, Math.round(rawGps * D.LOTTO_CFG.gpsCostMult));
    var lLeft = Math.max(0, Math.ceil((S.lottoDrawAt - now) / 1000));
    var locked = S.lottoPicked && S.lottoPicked.length === 3;
    var actArr = locked ? S.lottoPicked : S.lottoDraft;

    h += '<div class="ty-sec-title"><span>🎰 第 #' + S.lottoRound + ' 期商业街徽章摇奖</span><span class="ty-tag">' + lLeft + 's 后自动开奖</span></div>';
    h += '<div class="ty-card">' +
      '<small style="color:#cbd5e1;font-size:11.5px;">6枚家族徽章任选3枚锁注！中1枚得<b>6💎</b>，中2枚得<b>20💎</b>，3枚全中狂揽<b>72💎特等奖</b>（未中也保底1💎）！</small>' +
      '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;">' +
        D.LOTTO_EMBLEMS.map(function (em) {
          var on = actArr.indexOf(em.id) >= 0;
          return '<button class="ty-btn sm' + (on ? ' pink' : '') + '" data-ty="tog-em" data-id="' + em.id + '"' + (locked ? ' disabled' : '') + '>' + em.icon + ' ' + esc(em.name) + '</button>';
        }).join('') +
      '</div>' +
      (locked
        ? '<div style="text-align:center;font-size:12px;color:#4ade80;padding:6px;">✅ 本期注单已锁定，请等待开奖播报！</div>'
        : '<button class="ty-btn gold" data-ty="bet-lotto"' + (S.lottoDraft.length === 3 && S.gold >= lCost ? '' : ' disabled') + '>🎰 锁定本期注单 (' + fmt(lCost) + ' 金币)</button>') +
      (S.lottoLog.length ? '<div style="font-size:11px;color:#94a3b8;border-top:1px solid #313866;padding-top:6px;">' + S.lottoLog.slice(0, 3).map(esc).join('<br>') + '</div>' : '') +
    '</div>';
    return h;
  }

  // 3) 次元创投交易所（星钻来源②）
  function htmlInvest() {
    var sdef = D.STOCKS.filter(function (x) { return x.id === S.selStock; })[0] || D.STOCKS[0];
    var mst = S.stocks[sdef.id];
    var costB = mst.shares * mst.avgCost, mVal = mst.shares * mst.price;
    var pnl = mVal - costB, pct = costB > 0 ? (pnl / costB) * 100 : 0;
    var thPct = Math.round(stockProfitThreshold() * 100);

    var h = '<div class="ty-sec-title"><span>📈 次元股票波段交易所 (星钻途径②)</span><span class="ty-tag">+' + thPct + '%止盈产钻</span></div>';
    h += '<div class="ty-card">' +
      '<div style="background:rgba(56,189,248,0.14);border:1px solid #38bdf8;border-radius:8px;padding:6px 9px;font-size:11.5px;color:#e0f2fe;">' + esc(S.news && S.news.text) + '</div>' +
      '<div class="ty-grid2">' + D.STOCKS.map(function (st) {
        var ms = S.stocks[st.id], prev = ms.history[ms.history.length - 2] || st.base;
        var up = ms.price >= prev;
        return '<button class="ty-btn sm" style="justify-content:space-between;' + (st.id === sdef.id ? 'border-color:#38bdf8;background:#253166;' : '') + '" data-ty="sel-stk" data-id="' + st.id + '">' +
          '<span>' + esc(st.name.slice(0, 6)) + '</span><span style="color:' + (up ? '#4ade80' : '#f43f5e') + '">' + ms.price.toFixed(1) + (up ? '▲' : '▼') + '</span></button>';
      }).join('') + '</div>' +
      '<canvas id="tyStockCanvas" width="460" height="145"></canvas>' +
      '<div style="display:flex;justify-content:space-between;font-size:11.5px;">' +
        '<span>持仓：<b>' + fmt(mst.shares) + '股</b>' + (mst.shares > 0 ? ' (均价' + mst.avgCost.toFixed(1) + ')' : '') + '</span>' +
        '<span style="color:' + (pnl >= 0 ? '#4ade80' : '#f43f5e') + ';font-weight:700;">' +
          (mst.shares > 0 ? (pnl >= 0 ? '+' : '') + pct.toFixed(1) + '%' + (pct >= thPct ? ' 💎达产钻线!' : '') : '盈利≥+' + thPct + '%平仓得星钻') + '</span>' +
      '</div>' +
      '<div style="display:flex;gap:6px;">' +
        '<button class="ty-btn cyan" style="flex:1;" data-ty="buy-stk" data-r="0.3">买入30%仓</button>' +
        '<button class="ty-btn cyan" style="flex:1;" data-ty="buy-stk" data-r="0.6">买入60%仓</button>' +
        '<button class="ty-btn ' + (pct >= thPct ? 'green' : '') + '" style="flex:1.1;" data-ty="sell-stk"' + (mst.shares > 0 ? '' : ' disabled') + '>' + (pct >= thPct ? '💎止盈领钻!' : '平仓卖出') + '</button>' +
      '</div></div>';

    // 天使轮路演尽调室
    var p = S.pitch, act = S.activePitch, now = Date.now();
    h += '<div class="ty-sec-title"><span>🕵️ 天使轮创业路演尽调室</span><span class="ty-tag">尽调卡 ' + S.intelCards + '张</span></div>';
    h += '<div class="ty-card">';
    if (act) {
      var left = Math.max(0, Math.ceil((act.endAt - now) / 1000));
      var rdy = now >= act.endAt;
      h += '<b>🚀 孵化中：《' + esc(act.pitch.title) + '》</b>' +
        '<small style="color:#94a3b8;">创始人：' + esc(act.pitch.founder) + ' · 本金 ' + fmt(act.pitch.cost) + ' 金币</small>' +
        '<button class="ty-btn ' + (rdy ? 'green' : '') + '" data-ty="claim-pitch"' + (rdy ? '' : ' disabled') + '>' +
          (rdy ? '🎁 结算孵化回报 & 股权星钻!' : '⏳ 孵化倒计时 ' + left + 's') + '</button>';
    } else if (p) {
      h += '<div style="display:flex;justify-content:space-between;"><b>📑 《' + esc(p.title) + '》</b><span class="ty-tag">' + esc(p.founder) + '</span></div>' +
        '<small style="color:#cbd5e1;">融资额：<b>' + fmt(p.cost) + ' 金币</b> (' + p.sec + '秒) · 优质孵化产 <b>10~18 💎</b></small>' +
        '<div style="background:#131630;padding:7px 9px;border-radius:8px;font-size:11.5px;">' +
          (!p.inspected
            ? '<span style="color:#fde047;">❓ 未尽职调查（盲投若遇伪劣项目将亏损本金且0钻！）</span>'
            : p.legit
              ? '<span style="color:#4ade80;font-weight:700;">✅ 尽调优质：' + esc(p.good) + '</span>'
              : '<span style="color:#f43f5e;font-weight:700;">⚠️ 爆雷警告：' + esc(p.trap) + '（快换下一个！）</span>') +
        '</div>' +
        '<div style="display:flex;gap:6px;">' +
          (!p.inspected ? '<button class="ty-btn gold" style="flex:1;" data-ty="dd-pitch">🔍 尽调(' + (S.intelCards > 0 ? '情报卡' : fmt(p.ddCost) + '金') + ')</button>' : '') +
          '<button class="ty-btn cyan" style="flex:1;" data-ty="go-pitch"' + (S.gold >= p.cost ? '' : ' disabled') + '>🤝 签投</button>' +
          '<button class="ty-btn sm" data-ty="next-pitch">换人</button></div>';
    }
    if (S.investLog.length) {
      h += '<div style="font-size:11px;color:#94a3b8;border-top:1px solid #313866;padding-top:6px;">' + S.investLog.slice(0, 3).map(esc).join('<br>') + '</div>';
    }
    h += '</div>';
    return h;
  }

  // 4) 次元远征团 & 12件镇店奇物陈列馆
  function htmlExpRelics() {
    var cards = getOwnedCards(), cmap = {}, i;
    for (i = 0; i < cards.length; i++) cmap[cards[i].key] = cards[i];
    var idleCards = cards.filter(function (c) { return !findCardAssignment(c.key); });
    var now = Date.now();

    var h = '<div class="ty-sec-title"><span>🛵 看板娘次元远征团</span><span class="ty-tag">闲置角色 ' + idleCards.length + '人</span></div>';
    for (i = 0; i < D.EXPEDITIONS.length; i++) {
      var ex = D.EXPEDITIONS[i], run = S.activeExps[ex.id];
      var recFam = D.FAMILIES[ex.recFam];
      h += '<div class="ty-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;">' +
          '<b>' + ex.icon + ' ' + esc(ex.name) + '</b>' +
          '<span class="ty-tag">推荐：' + esc(recFam ? recFam.name : ex.recFam) + ' · ' + ex.sec + 's</span>' +
        '</div>' +
        '<small style="color:#94a3b8;font-size:11.5px;">' + esc(ex.sub) + '（产出：奇物盲盒 / 秘书好感礼物 / 礼券 / 金币）</small>';
      if (run) {
        var rdy = now >= run.endAt;
        var left = Math.max(0, Math.ceil((run.endAt - now) / 1000));
        h += '<div style="display:flex;gap:6px;align-items:center;">' +
          run.teamKeys.map(function (k) {
            var c = cmap[k];
            return c ? '<img src="' + esc(TS.pxUrl(c.waifu.pxFile)) + '" style="width:32px;height:32px;image-rendering:pixelated;border-radius:6px;border:1px solid #fff;" alt="">' : '';
          }).join('') +
          '<button class="ty-btn ' + (rdy ? 'green' : '') + '" style="flex:1;" data-ty="claim-exp" data-id="' + ex.id + '"' + (rdy ? '' : ' disabled') + '>' +
            (rdy ? '🎁 迎接归来领战利品!' : '🛵 远征探索中 (' + left + 's)') + '</button></div>';
      } else {
        h += '<button class="ty-btn cyan" data-ty="auto-exp" data-id="' + ex.id + '"' + (idleCards.length > 0 ? '' : ' disabled') + '>' +
          (idleCards.length > 0 ? '⚡ 一键选派最强闲置小队出发' : '暂无闲置角色（去事务所拆包吧！）') + '</button>';
      }
      h += '</div>';
    }

    h += '<div class="ty-sec-title"><span>🏺 镇店奇物陈列馆 (' + Object.keys(S.relics).length + '/12)</span>' +
      '<button class="ty-btn sm pink" data-ty="open-relic"' + (S.relicBoxes > 0 ? '' : ' disabled') + '>🎁 开启奇物盲盒 (×' + S.relicBoxes + ')</button></div>';
    h += '<div class="ty-relic-grid">';
    for (i = 0; i < D.RELICS.length; i++) {
      var rl = D.RELICS[i], lv = S.relics[rl.id] || 0;
      h += '<div class="ty-card" style="padding:9px;' + (lv > 0 ? 'border-color:#fbbf24;' : 'opacity:0.58;') + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;">' +
          '<b style="font-size:12.5px;">' + rl.icon + ' ' + esc(rl.name) + '</b>' +
          '<span style="color:#fde047;font-size:11px;">' + (lv > 0 ? lv + '★' : '未鉴定') + '</span>' +
        '</div>' +
        '<small style="font-size:10.5px;color:#cbd5e1;">' + esc(rl.desc) + '</small></div>';
    }
    h += '</div>';
    return h;
  }

  // 5) 看板娘事务所（深度联动 model-hub 原有抽卡包 + 特训升星 + 家族共鸣）
  function htmlAgency() {
    var cards = getOwnedCards();
    var pks = (w.Game && w.Game.packCounts) ? w.Game.packCounts() : { basic: 0, sr: 0, ssr: 0, ur: 0, v: {} };
    var fb = activeFamilyBondBonus(cards);

    var h = '<div class="ty-card" style="background:linear-gradient(120deg,rgba(24,22,54,0.92),rgba(66,24,78,0.82)),url(assets/tycoon/anime_gacha_banner.jpg) center/cover;border-color:#ff8fab;">' +
      '<b style="font-size:15px;">✨ 星樱事务所 × 模型抽卡联动补给站</b>' +
      '<small style="color:#f1f5f9;font-size:11.5px;line-height:1.45;">商业街赚到的【💎星钻】可直接兑换本软件<b>原生模型补充包（最高直兑 UR 传说包！）</b>。所有抽到的模型看板娘实时同步至此，可驻店、可当秘书、可远征！</small>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">' +
        '<span class="ty-tag">持有基础包:' + (pks.basic || 0) + '</span>' +
        '<span class="ty-tag">SR包:' + (pks.sr || 0) + '</span>' +
        '<span class="ty-tag">SSR包:' + (pks.ssr || 0) + '</span>' +
        '<span class="ty-tag">UR包:' + (pks.ur || 0) + '</span>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">' +
        ((pks.basic || 0) > 0 ? '<button class="ty-btn cyan" style="flex:1;" data-ty="quick-open" data-t="basic">⚡ 现场拆基础包 (×' + pks.basic + ')</button>' : '') +
        ((pks.sr || 0) > 0 ? '<button class="ty-btn cyan" style="flex:1;" data-ty="quick-open" data-t="sr">⚡ 拆SR包 (×' + pks.sr + ')</button>' : '') +
        ((pks.ssr || 0) > 0 ? '<button class="ty-btn gold" style="flex:1;" data-ty="quick-open" data-t="ssr">⚡ 拆SSR包 (×' + pks.ssr + ')</button>' : '') +
        ((pks.ur || 0) > 0 ? '<button class="ty-btn pink" style="flex:1;" data-ty="quick-open" data-t="ur">⚡ 拆UR传说包! (×' + pks.ur + ')</button>' : '') +
        '<button class="ty-btn sm" data-ty="goto-gacha">🎴 去抽卡页手撕封条 ›</button>' +
      '</div></div>';

    // 星钻兑换卡包货架
    h += '<div class="ty-sec-title"><span>💎 星钻兑换原生抽卡包</span><span class="ty-tag">持有 ' + S.diamonds + ' 💎</span></div>';
    h += '<div class="ty-relic-grid">' + D.PACK_SHOP.map(function (it) {
      return '<div class="ty-card" style="padding:9px;border-color:' + it.color + '88;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;">' +
          '<b style="font-size:12.5px;">' + esc(it.name) + '</b>' +
          '<span class="ty-tag" style="color:' + it.color + '">' + esc(it.badge) + '</span>' +
        '</div>' +
        '<small style="font-size:10.5px;color:#94a3b8;">' + esc(it.desc) + '</small>' +
        '<button class="ty-btn sm cyan" data-ty="buy-pack" data-id="' + it.id + '"' + (S.diamonds >= it.costDia ? '' : ' disabled') + '>💎 ' + it.costDia + ' 星钻兑换并拆包</button></div>';
    }).join('') + '</div>';

    // 七大家族共鸣羁绊
    h += '<div class="ty-sec-title"><span>💞 七大二次元家族共鸣光环</span><span class="ty-tag">总增益 +' + Math.round(fb.bonus * 100) + '%</span></div>';
    h += '<div class="ty-card" style="gap:6px;">' + D.FAMILY_BONDS.map(function (b) {
      var on = !!fb.activeIds[b.id];
      return '<div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;padding:4px 6px;border-radius:7px;background:' + (on ? 'rgba(74,222,128,0.14)' : '#141730') + ';">' +
        '<span><b>' + esc(b.name) + '</b> — ' + esc(b.desc) + '</span>' +
        '<span style="color:' + (on ? '#4ade80' : '#64748b') + ';font-weight:700;white-space:nowrap;margin-left:6px;">' + (on ? '✔生效' : '未达成') + '</span></div>';
    }).join('') + '</div>';

    // 看板娘名册与特训升星
    h += '<div class="ty-sec-title"><span>👥 已签约看板娘名册 (' + cards.length + '人)</span><span class="ty-tag">支持星钻特训升5★</span></div>';
    if (!cards.length) {
      h += '<div class="ty-card" style="text-align:center;padding:22px;color:#94a3b8;">还没有已收集的角色卡，快点上方「现场拆基础包」召唤你的第一批看板娘吧！</div>';
    } else {
      h += '<div class="ty-relic-grid">' + cards.slice(0, 36).map(function (c) {
        var famCfg = D.FAMILIES[c.waifu.fam] || D.FAMILIES.Gemini;
        var ef = calcCardShopEffect(c, null);
        var asg = findCardAssignment(c.key);
        var nextStarCost = c.stars < 5 ? D.CARD_BALANCE.starCosts[c.stars] : 0;
        return '<div class="ty-card" style="padding:9px;">' +
          '<div style="display:flex;gap:8px;align-items:center;">' +
            '<img src="' + esc(TS.pxUrl(c.waifu.pxFile)) + '" style="width:46px;height:46px;image-rendering:pixelated;border-radius:10px;background:#131630;border:1.5px solid ' + famCfg.color + ';" alt="">' +
            '<div style="flex:1;min-width:0;">' +
              '<div style="font-weight:800;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"><span class="ty-rar ' + c.rarity + '">' + c.rarity + '</span> ' + esc(c.waifu.skinName) + '</div>' +
              '<div style="font-size:10.5px;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">原型:' + esc(c.name) + '</div>' +
              '<div style="font-size:10.5px;color:#fde047;">' + '★'.repeat(c.stars) + ' · ' + esc(famCfg.specName) + '</div>' +
            '</div>' +
          '</div>' +
          '<div style="font-size:11px;color:#4ade80;display:flex;justify-content:space-between;">' +
            '<span>驻店 +' + Math.round(ef.bonus * 100) + '% (对口再+50%)</span>' +
            '<span style="color:#94a3b8;">' + (asg ? esc(asg.label) : '空闲') + '</span>' +
          '</div>' +
          (c.stars < 5
            ? '<button class="ty-btn sm gold" data-ty="train-star" data-k="' + esc(c.key) + '"' + (S.diamonds >= nextStarCost ? '' : ' disabled') + '>★ 特训升' + (c.stars + 1) + '星 (' + nextStarCost + '💎)</button>'
            : '<span class="ty-tag" style="text-align:center;">🌟 已达最高 5★ 传说店长</span>') +
        '</div>';
      }).join('') + '</div>';
    }
    return h;
  }

  // 6) 商会委托室
  function questProg(q) {
    if (q.type === 'shops') return D.SHOPS.filter(function (s) { return S.shops[s.id].owned; }).length;
    if (q.type === 'assigned') {
      var cnt = 0;
      D.SHOPS.forEach(function (s) { cnt += S.shops[s.id].staffIds.filter(Boolean).length; });
      return cnt;
    }
    if (q.type === 'max_lv') {
      var ml = 0;
      D.SHOPS.forEach(function (s) { if (S.shops[s.id].level > ml) ml = S.shops[s.id].level; });
      return ml;
    }
    if (q.type === 'exp_done') return S.expDoneCount || 0;
    if (q.type === 'fest_win') return S.festWinCount || 0;
    if (q.type === 'sec_lv') return S.secLv || 1;
    return 0;
  }

  function htmlQuests() {
    var h = '<div class="ty-sec-title"><span>📋 星樱商会经营委托</span><span class="ty-tag">送金币/礼券/奇物盒/礼物</span></div>';
    for (var i = 0; i < D.QUESTS.length; i++) {
      var q = D.QUESTS[i], cl = !!S.claimedQuests[q.id];
      var pg = questProg(q), rdy = !cl && pg >= q.need;
      h += '<div class="ty-card" style="' + (rdy ? 'border-color:#4ade80;' : cl ? 'opacity:0.55;' : '') + '">' +
        '<div style="display:flex;justify-content:space-between;"><b>' + (cl ? '✅ ' : '📌 ') + esc(q.title) + '</b><span class="ty-tag">' + Math.min(pg, q.need) + '/' + q.need + '</span></div>' +
        '<small style="color:#cbd5e1;font-size:11.5px;">' + esc(q.desc) + '</small>' +
        '<small style="color:#fde047;font-size:11px;">奖励：+' + fmt(q.gold) + '金' +
          (q.voucher ? ' · 🎟️礼券×' + q.voucher : '') +
          (q.intel ? ' · 🕵️尽调卡×' + q.intel : '') +
          (q.relicBox ? ' · 🏺奇物盲盒×' + q.relicBox : '') +
          (q.giftId ? ' · 🎁伴手礼×1' : '') + '</small>' +
        '<button class="ty-btn sm ' + (rdy ? 'green' : '') + '" data-ty="claim-q" data-id="' + q.id + '"' + (rdy ? '' : ' disabled') + '>' +
          (cl ? '已领取' : rdy ? '🎁 领取商会赏金' : '进行中') + '</button></div>';
    }
    return h;
  }

  // ==================== 模态框（指派店员 / 赠礼 / 换秘书 / 突发事件 / 开卡展示） ====================
  function showModal(html) {
    var mask = doc.getElementById('tyModalMask'), box = doc.getElementById('tyModalBox');
    if (!mask || !box) return;
    box.innerHTML = html;
    mask.hidden = false;
    modalOpen = true;
  }
  function hideModal() {
    var mask = doc.getElementById('tyModalMask');
    if (mask) mask.hidden = true;
    modalOpen = false;
  }

  function openAssignModal(shopId, slotIdx) {
    var sh = D.SHOPS.filter(function (s) { return s.id === shopId; })[0];
    var cards = getOwnedCards();
    var curKey = S.shops[shopId].staffIds[slotIdx];

    cards.sort(function (a, b) {
      return calcCardShopEffect(b, sh).bonus - calcCardShopEffect(a, sh).bonus;
    });

    var h = '<div class="ty-sec-title"><span>👤 派遣看板娘 · ' + esc(sh.name) + '</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>';
    if (curKey) {
      h += '<button class="ty-btn sm pink" data-ty="do-assign" data-sh="' + shopId + '" data-sl="' + slotIdx + '" data-k="">卸下当前岗位看板娘</button>';
    }
    if (!cards.length) {
      h += '<div style="padding:18px;text-align:center;color:#94a3b8;">还没有角色卡！点底部【✨事务所】拆开免费新手卡包即可派遣！</div>';
    } else {
      h += '<div style="display:flex;flex-direction:column;gap:7px;">' + cards.slice(0, 30).map(function (c) {
        var ef = calcCardShopEffect(c, sh);
        var asg = findCardAssignment(c.key);
        var inExp = asg && asg.kind === 'exp';
        return '<div class="ty-card" style="padding:8px;flex-direction:row;align-items:center;justify-content:space-between;">' +
          '<div style="display:flex;gap:8px;align-items:center;min-width:0;">' +
            '<img src="' + esc(TS.pxUrl(c.waifu.pxFile)) + '" style="width:40px;height:40px;image-rendering:pixelated;" alt="">' +
            '<div style="min-width:0;">' +
              '<div style="font-weight:700;font-size:12.5px;"><span class="ty-rar ' + c.rarity + '">' + c.rarity + '</span> ' + esc(c.waifu.skinName) + ' (' + c.stars + '★)</div>' +
              '<div style="font-size:11px;color:' + (ef.matched ? '#4ade80' : '#38bdf8') + ';">本店营收 +' + Math.round(ef.bonus * 100) + '%' + (ef.matched ? ' ♥业态对口!' : '') + '</div>' +
            '</div>' +
          '</div>' +
          '<button class="ty-btn sm ' + (ef.matched ? 'green' : 'cyan') + '" data-ty="do-assign" data-sh="' + shopId + '" data-sl="' + slotIdx + '" data-k="' + esc(c.key) + '"' + (inExp ? ' disabled' : '') + '>' +
            (inExp ? '远征中' : asg ? '调派来此' : '上岗') + '</button></div>';
      }).join('') + '</div>';
    }
    showModal(h);
  }

  function openGiftModal() {
    var needExp = S.secLv * 60;
    var h = '<div class="ty-sec-title"><span>🎁 秘书看板娘好感赠礼 (Lv.' + S.secLv + ')</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
      '<small style="color:#cbd5e1;">当前好感进度：' + S.secExp + ' / ' + needExp + '（每升1级全街营收永久+8%，Lv.3解锁自动代收巡店小费！）</small>' +
      '<div style="display:flex;flex-direction:column;gap:8px;">' + D.GIFTS.map(function (g) {
        var cnt = (S.gifts && S.gifts[g.id]) || 0;
        return '<div class="ty-card" style="flex-direction:row;align-items:center;justify-content:space-between;padding:9px;">' +
          '<div><b>' + g.icon + ' ' + esc(g.name) + ' (持有 ' + cnt + ')</b><div style="font-size:11px;color:#94a3b8;">' + esc(g.desc) + '</div></div>' +
          '<button class="ty-btn sm pink" data-ty="give-gift" data-id="' + g.id + '"' + (cnt > 0 ? '' : ' disabled') + '>赠送</button></div>';
      }).join('') + '</div>';
    showModal(h);
  }

  function showPackRevealModal(res) {
    if (!res || !res.cards || !res.cards.length) return;
    var h = '<div class="ty-sec-title"><span>🎉 新看板娘签约报到！</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
      '<div class="ty-relic-grid">' + res.cards.map(function (m) {
        var wf = TS.resolveCardWaifu(m);
        return '<div class="ty-card" style="align-items:center;text-align:center;padding:10px;">' +
          '<span class="ty-rar ' + m.rarity + '">' + m.rarity + '</span>' +
          '<img src="' + esc(TS.pxUrl(wf.pxFile)) + '" style="width:64px;height:64px;image-rendering:pixelated;" alt="">' +
          '<b style="font-size:13px;">' + esc(wf.skinName) + '</b>' +
          '<small style="font-size:10.5px;color:#94a3b8;">[' + esc(wf.famTitle) + '] ' + esc(m.name) + '</small></div>';
      }).join('') + '</div>' +
      '<button class="ty-btn pink" data-ty="m-close">太棒了！安排入驻商业街</button>';
    showModal(h);
  }

  // ==================== 交互事件总控 ====================
  function onLayerClick(e) {
    var tabBtn = e.target.closest('[data-ty-tab]');
    if (tabBtn) {
      curTab = tabBtn.getAttribute('data-ty-tab');
      renderBody();
      var sc = doc.getElementById('tyScroll');
      if (sc && sc.scrollTop > 280) sc.scrollTop = 260;
      return;
    }
    if (e.target.id === 'tyModalMask') { hideModal(); return; }

    var b = e.target.closest('[data-ty]');
    if (!b) return;
    var act = b.getAttribute('data-ty');

    if (act === 'close') { close(); return; }
    if (act === 'm-close') { hideModal(); return; }
    if (act === 'goto-gacha') {
      close();
      var gTab = doc.querySelector('#tabs button[data-tab="game"]');
      if (gTab) gTab.click();
      return;
    }

    if (act === 'touch-sec') {
      S.secLineIdx = ((S.secLineIdx || 0) + 1) % 4;
      S.secExp = (S.secExp || 0) + 4;
      var need = S.secLv * 60;
      if (S.secExp >= need && S.secLv < 10) {
        S.secExp -= need; S.secLv += 1;
        toast('💗 秘书看板娘好感升至 Lv.' + S.secLv + '！全街营收光环提升！');
      }
      save(); renderHeader(); return;
    }
    if (act === 'gift-modal') { openGiftModal(); return; }
    if (act === 'give-gift') {
      var gid = b.getAttribute('data-id');
      var gd = D.GIFTS.filter(function (x) { return x.id === gid; })[0];
      if (gd && S.gifts[gid] > 0) {
        S.gifts[gid] -= 1;
        S.secExp += gd.exp;
        while (S.secExp >= S.secLv * 60 && S.secLv < 10) {
          S.secExp -= S.secLv * 60; S.secLv += 1;
        }
        toast('💗 秘书超开心！好感度大幅提升 (Lv.' + S.secLv + ')');
        save(); renderHeader(); openGiftModal();
      }
      return;
    }
    if (act === 'pick-sec') {
      var cs = getOwnedCards();
      showModal('<div class="ty-sec-title"><span>💗 选择商业街首席秘书娘</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
        '<div class="ty-relic-grid">' + cs.slice(0, 24).map(function (c) {
          return '<button class="ty-card" style="align-items:center;text-align:center;" data-ty="set-sec" data-k="' + esc(c.key) + '">' +
            '<img src="' + esc(TS.pxUrl(c.waifu.pxFile)) + '" style="width:52px;height:52px;image-rendering:pixelated;" alt="">' +
            '<b style="font-size:12px;"><span class="ty-rar ' + c.rarity + '">' + c.rarity + '</span> ' + esc(c.waifu.skinName) + '</b></button>';
        }).join('') + '</div>');
      return;
    }
    if (act === 'set-sec') {
      S.secKey = b.getAttribute('data-k');
      S.secLineIdx = 0;
      hideModal(); save(); renderHeader();
      toast('🌸 已更换商业街首席秘书娘！');
      return;
    }

    if (act === 'quick-open3' || act === 'quick-open') {
      var pType = act === 'quick-open3' ? 'basic' : b.getAttribute('data-t');
      var cnt = act === 'quick-open3' ? 3 : 1;
      if (w.Game && w.Game.quickOpenPack) {
        var r = w.Game.quickOpenPack(pType, null, cnt);
        if (r) {
          save(); renderHeader(); renderBody();
          showPackRevealModal(r);
        }
      }
      return;
    }

    if (act === 'sel-dist') { S.currentDistrict = b.getAttribute('data-id'); renderHeader(); renderBody(); return; }
    if (act === 'unlock-dist') {
      var did = b.getAttribute('data-id');
      var dd = D.DISTRICTS.filter(function (x) { return x.id === did; })[0];
      if (dd && S.gold >= dd.unlockCost) {
        S.gold -= dd.unlockCost; S.unlockedDist[did] = true; S.currentDistrict = did;
        save(); renderHeader(); renderBody();
        toast('🎊 成功开拓新商业版图【' + dd.name + '】！');
      }
      return;
    }
    if (act === 'upg-mode') {
      var mv = b.getAttribute('data-m');
      S.upgMode = mv === 'max' ? 'max' : Number(mv);
      renderBody(); return;
    }
    if (act === 'buy-shop') {
      var sh1 = D.SHOPS.filter(function (x) { return x.id === b.getAttribute('data-sh'); })[0];
      if (sh1 && !S.shops[sh1.id].owned && S.gold >= sh1.buyCost) {
        S.gold -= sh1.buyCost; S.shops[sh1.id].owned = true; S.shops[sh1.id].level = 1;
        addFever(16); save(); renderHeader(); renderBody();
        toast('🎉 【' + sh1.name + '】盛大开业！');
      }
      return;
    }
    if (act === 'upg-shop') {
      var sh2 = D.SHOPS.filter(function (x) { return x.id === b.getAttribute('data-sh'); })[0];
      var cs2 = getOwnedCards(), cm2 = {};
      cs2.forEach(function (c) { cm2[c.key] = c; });
      var pl = getUpgradePlan(sh2, cm2);
      if (pl.count > 0 && S.gold >= pl.cost) {
        var oldL = S.shops[sh2.id].level;
        S.gold -= pl.cost; S.shops[sh2.id].level += pl.count;
        var hitMs = D.MILESTONES.filter(function (ms) { return oldL < ms.lv && S.shops[sh2.id].level >= ms.lv; })[0];
        addFever(hitMs ? 35 : 5);
        save(); renderHeader(); renderBody();
        if (hitMs) toast('🌟 里程碑突破！【' + sh2.name + '】激活 ' + hitMs.label + '！');
      }
      return;
    }
    if (act === 'buy-prod') {
      var sh3 = D.SHOPS.filter(function (x) { return x.id === b.getAttribute('data-sh'); })[0];
      var pid = b.getAttribute('data-p');
      var pr = sh3 && sh3.products.filter(function (x) { return x.id === pid; })[0];
      if (pr && S.gold >= pr.cost && S.shops[sh3.id].level >= pr.lv) {
        S.gold -= pr.cost; S.shops[sh3.id].prods.push(pid);
        addFever(15); save(); renderBody();
        toast('🍽️ 招牌爆品【' + pr.name + '】研发成功！');
      }
      return;
    }
    if (act === 'assign-modal') { openAssignModal(b.getAttribute('data-sh'), Number(b.getAttribute('data-sl'))); return; }
    if (act === 'do-assign') {
      var ash = b.getAttribute('data-sh'), asl = Number(b.getAttribute('data-sl')), ak = b.getAttribute('data-k');
      if (ak) {
        var prev = findCardAssignment(ak);
        if (prev && prev.kind === 'shop') S.shops[prev.shopId].staffIds[prev.slot] = null;
      }
      S.shops[ash].staffIds[asl] = ak || null;
      hideModal(); save(); renderHeader(); renderBody();
      toast(ak ? '💖 看板娘已入驻上岗！' : '已调离休息');
      return;
    }

    // 商业祭典
    if (act === 'start-fest') {
      var fd = D.FESTIVALS.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
      var now = Date.now(), fCost = Math.max(180, Math.round(Math.max(5, getTotalGps(now)) * fd.costGpsSec));
      if (fd && S.gold >= fCost) {
        S.gold -= fCost;
        S.activeFestival = { id: fd.id, endAt: now + fd.durSec * 1000, clicks: 0, goalDone: false };
        S.festCdUntil[fd.id] = now + (fd.durSec + fd.cdSec) * 1000;
        save(); renderHeader(); renderBody();
        toast(fd.icon + ' 【' + fd.name + '】开幕！快猛戳街景商铺完成评委考核！');
      }
      return;
    }

    // 九宫格彩票与徽章摇奖
    if (act === 'new-scratch') {
      var useV = b.getAttribute('data-v') === '1';
      var rawG = Math.max(4, getTotalGps(Date.now()));
      var tc = Math.max(D.SCRATCH_CFG.baseCost, Math.round(rawG * D.SCRATCH_CFG.gpsCostMult));
      if (useV) { if (S.vouchers <= 0) return; S.vouchers -= 1; }
      else { if (S.scratchStock <= 0 || S.gold < tc) return; S.gold -= tc; S.scratchStock -= 1; }

      var deck = [
        { t: 'dia', d: randInt(5, 8), g: 0 }, { t: 'dia', d: randInt(2, 3), g: 0 }, { t: 'dia', d: randInt(2, 3), g: 0 },
        { t: 'mult', d: 0, g: 0 }, { t: 'gold', d: 0, g: Math.round(tc * 0.55) }, { t: 'gold', d: 0, g: Math.round(tc * 0.4) },
        { t: 'bomb', d: 0, g: 0 }, { t: 'bomb', d: 0, g: 0 }, { t: 'bomb', d: 0, g: 0 }
      ];
      for (var i = deck.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), tp = deck[i]; deck[i] = deck[j]; deck[j] = tp; }
      var cells = deck.map(function (it, idx) {
        var r = Math.floor(idx / 3), c = idx % 3, nb = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]], rd = 0;
        nb.forEach(function (p) {
          if (p[0] >= 0 && p[0] < 3 && p[1] >= 0 && p[1] < 3) {
            var nt = deck[p[0] * 3 + p[1]].t;
            if (nt === 'dia' || nt === 'mult') rd++;
          }
        });
        return { t: it.t, d: it.d, g: it.g, rev: false, radar: rd };
      });
      S.scratch = { cells: cells, used: 0, max: 3, dia: 0, gold: 0, mult: 1, risk: false, bombed: false, settled: false, exCost: Math.round(tc * 0.65) };
      save(); renderBody(); return;
    }
    if (act === 'pick-cell') {
      var sc = S.scratch, ci = Number(b.getAttribute('data-i'));
      if (!sc || sc.settled || sc.used >= sc.max || sc.cells[ci].rev) return;
      var cl = sc.cells[ci]; cl.rev = true; sc.used += 1;
      if (cl.t === 'dia') sc.dia += cl.d;
      else if (cl.t === 'gold') sc.gold += cl.g;
      else if (cl.t === 'mult') sc.mult *= 2;
      else if (cl.t === 'bomb' && sc.risk && sc.used === 4) sc.bombed = true;
      if (sc.used >= 4) finishScratch();
      save(); renderBody(); return;
    }
    if (act === 'risk-sc') {
      if (S.scratch && S.gold >= S.scratch.exCost) {
        S.gold -= S.scratch.exCost; S.scratch.risk = true; S.scratch.max = 4;
        renderBody();
      }
      return;
    }
    if (act === 'settle-sc') { finishScratch(); save(); renderBody(); return; }
    if (act === 'tog-em') {
      var eid = b.getAttribute('data-id'), dr = S.lottoDraft.slice();
      var ix = dr.indexOf(eid);
      if (ix >= 0) dr.splice(ix, 1); else { if (dr.length >= 3) dr.shift(); dr.push(eid); }
      S.lottoDraft = dr; renderBody(); return;
    }
    if (act === 'bet-lotto') {
      var lc = Math.max(D.LOTTO_CFG.baseCost, Math.round(Math.max(4, getTotalGps(Date.now())) * D.LOTTO_CFG.gpsCostMult));
      if (S.lottoDraft.length === 3 && S.gold >= lc) {
        S.gold -= lc; S.lottoPicked = S.lottoDraft.slice(); S.lottoBet = lc;
        save(); renderBody(); toast('🎰 已锁定本期徽章注单！');
      }
      return;
    }

    // 股票与创投路演
    if (act === 'sel-stk') { S.selStock = b.getAttribute('data-id'); renderBody(); return; }
    if (act === 'buy-stk') {
      var ratio = Number(b.getAttribute('data-r')), ms = S.stocks[S.selStock];
      var spend = Math.floor(S.gold * ratio), buyN = Math.floor(spend / ms.price);
      if (buyN <= 0) { toast('金币不足买入至少1股'); return; }
      var costNow = buyN * ms.price;
      ms.avgCost = Number(((ms.shares * ms.avgCost + costNow) / (ms.shares + buyN)).toFixed(2));
      if (ms.shares === 0) ms.boughtAt = Date.now();
      ms.shares += buyN; S.gold = Math.max(0, S.gold - costNow);
      save(); renderBody(); return;
    }
    if (act === 'sell-stk') {
      var ms2 = S.stocks[S.selStock];
      if (!ms2 || ms2.shares <= 0) return;
      var rev = Math.round(ms2.shares * ms2.price), cb = Math.round(ms2.shares * ms2.avgCost);
      var pf = rev - cb, pp = cb > 0 ? pf / cb : 0;
      var th = stockProfitThreshold();
      var dGain = 0;
      if (pp >= th && cb >= Math.max(80, getTotalGps(Date.now()) * 2.5)) {
        dGain = pp >= 0.25 ? randInt(12, 19) : pp >= 0.14 ? randInt(6, 11) : randInt(3, 6);
      }
      S.gold += rev; S.diamonds += dGain;
      ms2.shares = 0; ms2.avgCost = 0; ms2.divTicks = 0;
      var ltxt = '平仓 ' + (pp >= 0 ? '+' : '') + (pp * 100).toFixed(1) + '%' + (dGain > 0 ? ' → 斩获 +' + dGain + ' 💎!' : ' (未达止盈钻线)');
      S.investLog.unshift(ltxt);
      save(); renderBody(); toast(dGain > 0 ? '💎 漂亮波段！' + ltxt : '📊 ' + ltxt);
      return;
    }
    if (act === 'dd-pitch') {
      if (!S.pitch || S.pitch.inspected) return;
      if (S.intelCards > 0) S.intelCards -= 1;
      else if (S.gold >= S.pitch.ddCost) S.gold -= S.pitch.ddCost;
      else { toast('金币不足支付尽调费'); return; }
      S.pitch.inspected = true; save(); renderBody(); return;
    }
    if (act === 'next-pitch') { S.pitch = mkPitch(getTotalGps(Date.now())); renderBody(); return; }
    if (act === 'go-pitch') {
      if (!S.activePitch && S.pitch && S.gold >= S.pitch.cost) {
        S.gold -= S.pitch.cost;
        S.activePitch = { pitch: S.pitch, startAt: Date.now(), endAt: Date.now() + S.pitch.sec * 1000 };
        S.pitch = mkPitch(getTotalGps(Date.now()));
        save(); renderBody(); toast('🤝 已签署路演投资，进入商业孵化期！');
      }
      return;
    }
    if (act === 'claim-pitch') {
      if (!S.activePitch || Date.now() < S.activePitch.endAt) return;
      var pt = S.activePitch.pitch; S.activePitch = null;
      if (pt.legit) {
        var gb = Math.round(pt.cost * 1.6), db = randInt(10, 18);
        S.gold += gb; S.diamonds += db;
        var okMsg = '🎉 《' + pt.title + '》孵化大成功！回款 ' + fmt(gb) + '金 + ' + db + ' 💎！';
        S.investLog.unshift(okMsg); toast(okMsg);
      } else {
        var sv = Math.round(pt.cost * 0.35); S.gold += sv;
        var failMsg = '💥 《' + pt.title + '》爆雷亏损！仅收回残值 ' + fmt(sv) + '金，0💎';
        S.investLog.unshift(failMsg); toast(failMsg);
      }
      save(); renderBody(); return;
    }

    // 远征与奇物盲盒
    if (act === 'auto-exp') {
      var exId = b.getAttribute('data-id');
      var exDef = D.EXPEDITIONS.filter(function (x) { return x.id === exId; })[0];
      var idle = getOwnedCards().filter(function (c) { return !findCardAssignment(c.key); });
      if (!exDef || !idle.length) return;
      idle.sort(function (a, b2) {
        var am = a.waifu.fam === exDef.recFam ? 100 : 0, bm = b2.waifu.fam === exDef.recFam ? 100 : 0;
        return (bm + b2.score) - (am + a.score);
      });
      var team = idle.slice(0, 3).map(function (c) { return c.key; });
      S.activeExps[exId] = { teamKeys: team, startAt: Date.now(), endAt: Date.now() + exDef.sec * 1000 };
      save(); renderBody(); toast('🛵 看板娘远征小队已出发！');
      return;
    }
    if (act === 'claim-exp') {
      var eid2 = b.getAttribute('data-id'), run2 = S.activeExps[eid2];
      var exd2 = D.EXPEDITIONS.filter(function (x) { return x.id === eid2; })[0];
      if (!run2 || Date.now() < run2.endAt) return;
      delete S.activeExps[eid2];
      S.expDoneCount = (S.expDoneCount || 0) + 1;
      var gGain = Math.max(180, Math.round(Math.max(6, getTotalGps(Date.now())) * exd2.goldGpsMult));
      S.gold += gGain;
      var drops = ['+' + fmt(gGain) + '金'];
      if (Math.random() < exd2.relicChance) { S.relicBoxes += 1; drops.push('🏺奇物盲盒×1'); }
      if (Math.random() < (exd2.giftChance || 0)) {
        var rg = D.GIFTS[Math.floor(Math.random() * D.GIFTS.length)];
        S.gifts[rg.id] = (S.gifts[rg.id] || 0) + 1;
        drops.push(rg.icon + rg.name + '×1');
      }
      if (Math.random() < (exd2.voucherChance || 0)) { S.vouchers += 1; drops.push('🎟️礼券×1'); }
      if (Math.random() < (exd2.intelChance || 0)) { S.intelCards += 1; drops.push('🕵️尽调卡×1'); }
      save(); renderBody(); toast('🎒 远征大丰收：' + drops.join(' · '));
      return;
    }
    if (act === 'open-relic') {
      if (S.relicBoxes <= 0) return;
      S.relicBoxes -= 1;
      var pickR = D.RELICS[Math.floor(Math.random() * D.RELICS.length)];
      var curLv = S.relics[pickR.id] || 0;
      S.relics[pickR.id] = Math.min(5, curLv + 1);
      save(); renderBody();
      toast('🏺 鉴定出镇店奇物【' + pickR.icon + pickR.name + '】→ ' + S.relics[pickR.id] + '★！');
      return;
    }

    // 事务所兑换原生抽卡包 & 特训升星
    if (act === 'buy-pack') {
      var pit = D.PACK_SHOP.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
      if (!pit || S.diamonds < pit.costDia || !w.Game) return;
      S.diamonds -= pit.costDia;
      w.Game.grantPacks(pit.give);
      var openCnt = pit.id === 'basic_3' ? 3 : 1;
      var openedRes = w.Game.quickOpenPack(pit.vendor ? 'basic' : pit.openKey, pit.vendor || null, openCnt);
      save(); renderHeader(); renderBody();
      if (openedRes) showPackRevealModal(openedRes);
      else toast('🎴 卡包已存入你的抽卡背包！');
      return;
    }
    if (act === 'train-star') {
      var tk = b.getAttribute('data-k'), curS = S.cardStars[tk] || 1;
      var sCost = D.CARD_BALANCE.starCosts[curS];
      if (curS < 5 && S.diamonds >= sCost) {
        S.diamonds -= sCost; S.cardStars[tk] = curS + 1;
        save(); renderBody(); toast('🌟 特训成功！看板娘晋升至 ' + (curS + 1) + '★！');
      }
      return;
    }

    // 委托与街区突发事件
    if (act === 'claim-q') {
      var q = D.QUESTS.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0];
      if (q && !S.claimedQuests[q.id] && questProg(q) >= q.need) {
        S.claimedQuests[q.id] = 1;
        S.gold += q.gold;
        S.vouchers += q.voucher || 0;
        S.intelCards += q.intel || 0;
        S.relicBoxes += q.relicBox || 0;
        if (q.giftId) S.gifts[q.giftId] = (S.gifts[q.giftId] || 0) + 1;
        addFever(q.fever || 25);
        save(); renderHeader(); renderBody();
        toast('🎁 委托完成！赏金与道具已入账');
      }
      return;
    }
    if (act === 'event-modal' && S.streetEvent) {
      var ev = S.streetEvent, rgps = Math.max(5, getTotalGps(Date.now()));
      var ca = Math.round(rgps * ev.a.costSec);
      showModal('<div class="ty-sec-title"><span>' + ev.icon + ' ' + esc(ev.title) + '</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
        '<p style="margin:0;font-size:13px;color:#e2e8f0;line-height:1.5;">' + esc(ev.desc) + '</p>' +
        '<button class="ty-btn pink" data-ty="do-ev" data-c="a"' + (S.gold >= ca ? '' : ' disabled') + '>🌟 ' + esc(ev.a.txt) + (ca ? ' (' + fmt(ca) + '金)' : '') + '</button>' +
        '<button class="ty-btn" data-ty="do-ev" data-c="b">🍀 ' + esc(ev.b.txt) + '</button>');
      return;
    }
    if (act === 'do-ev' && S.streetEvent) {
      var ev2 = S.streetEvent, ch = b.getAttribute('data-c') === 'a' ? ev2.a : ev2.b;
      var rg2 = Math.max(5, getTotalGps(Date.now())), cost2 = Math.round(rg2 * (ch.costSec || 0));
      if (S.gold < cost2) return;
      S.gold = S.gold - cost2 + Math.round(rg2 * ch.gainSec);
      S.vouchers += ch.voucher || 0;
      S.intelCards += ch.intel || 0;
      S.relicBoxes += ch.relicBox || 0;
      if (ch.giftId) S.gifts[ch.giftId] = (S.gifts[ch.giftId] || 0) + 1;
      S.streetEvent = null; S.nextEventAt = Date.now() + randInt(38, 55) * 1000;
      addFever(ch.fever || 25);
      hideModal(); save(); renderHeader(); renderBody();
      toast(ev2.icon + ' ' + ch.res);
    }
  }

  function finishScratch() {
    var sc = S.scratch;
    if (!sc || sc.settled) return;
    sc.settled = true;
    var fd = sc.dia * sc.mult, fg = sc.gold * sc.mult;
    if (sc.bombed) { fd = Math.floor(fd * 0.5); fg = Math.floor(fg * 0.5); }
    S.diamonds += fd; S.gold += fg;
    var msg = '📡 九宫探宝结算：+' + fd + ' 💎 · +' + fmt(fg) + '金' + (sc.bombed ? ' (第4刮踩雷减半!)' : '');
    S.lottoLog.unshift(msg);
    toast(msg);
  }

  // ==================== 打开 / 关闭 / 离线收益 / 安卓返回键 ====================
  function open() {
    ensureLayer();
    if (opened) return;
    var now = Date.now();
    opened = true;
    layer.hidden = false;
    var rep = settleBackgroundTime(now, false);
    renderHeader();
    renderBody();
    setTimeout(function () { if (layer) layer.classList.remove('out'); }, 16);
    if (rep && rep.awaySec >= 15 && (rep.offGold > 0 || rep.offDia > 0 || rep.refilled > 0 || rep.doneExps > 0 || rep.pitchDone)) {
      // 重用统一汇报弹窗
      S.lastTickAt = now - rep.awaySec * 1000;
      // 已经加过资产了，只弹出账本展示
      var extras = [];
      if (rep.offDia > 0) extras.push('💎 盈利持股股东分红 +' + rep.offDia + ' 星钻');
      if (rep.refilled > 0) extras.push('🎫 刮刮乐自动补货 +' + rep.refilled + ' 张');
      if (rep.doneExps > 0) extras.push('🛵 ' + rep.doneExps + ' 支远征小队已满载归来！');
      if (rep.pitchDone) extras.push('🚀 创投路演项目已孵化完毕可结算！');
      S.lastTickAt = now;
      showModal(
        '<div class="ty-sec-title"><span>🌙 秘书娘的后台/离线收益账本</span><button class="ty-btn sm" data-ty="m-close">✕</button></div>' +
        '<p style="margin:0;font-size:13px;line-height:1.5;">“店长欢迎回来♡ 后台挂机的 <b>' + esc(fmtAway(rep.awaySec)) + '</b> 里，商业街按 <b>' + rep.effPct + '% 满速</b>运转（最长支持离线 ' + rep.maxHours + ' 小时）！”</p>' +
        (rep.offGold > 0 ? '<div style="font-size:20px;font-weight:900;color:#fde047;text-align:center;padding:8px 0;">🪙 后台进账 +' + fmt(rep.offGold) + ' 金币</div>' : '') +
        (extras.length ? '<div style="background:#141730;border-radius:10px;padding:8px 10px;font-size:12px;color:#cbd5e1;line-height:1.6;">' + extras.map(esc).join('<br>') + '</div>' : '') +
        '<button class="ty-btn pink" data-ty="m-close">开心收下全部收益！</button>'
      );
    }
  }

  // 监听手机切后台/锁屏/切回前台，立刻存档并按真实流逝时间 100% 补发收益
  doc.addEventListener('visibilitychange', function () {
    if (doc.hidden) {
      save();
    } else if (opened) {
      settleBackgroundTime(Date.now(), true);
      renderHeader();
      renderBody();
    }
  });
  w.addEventListener('pagehide', save);
  w.addEventListener('beforeunload', save);

  var prevResume = w.__onResume;
  w.__onResume = function () {
    if (prevResume) try { prevResume.apply(w, arguments); } catch (e) {}
    if (opened) {
      settleBackgroundTime(Date.now(), true);
      renderHeader();
      renderBody();
    }
  };

  function close() {
    if (!opened) return;
    opened = false;
    hideModal();
    stage.unmount();
    save();
    layer.classList.add('out');
    setTimeout(function () { if (layer && !opened) { layer.hidden = true; layer.classList.remove('out'); } }, 180);
  }

  function handleBack() {
    if (!opened) return false;
    if (modalOpen) { hideModal(); return true; }
    close();
    return true;
  }

  var prevBack = w.__onBack;
  w.__onBack = function () {
    if (opened && handleBack()) return true;
    return prevBack ? prevBack.apply(w, arguments) : false;
  };

  w.Tycoon = {
    open: open,
    close: close,
    isOpen: function () { return opened; },
    handleBack: handleBack,
    state: function () { return S; }
  };
})(window);
