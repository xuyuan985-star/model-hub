/* game-sound.js — 抽卡模块音效：全部用 WebAudio 现场合成，不带任何音频文件。
   ES2019，IIFE，挂在 window.GameSound；面向 Chrome 91 WebView（无 ES module / 可选链 / ?? / class fields）。
   音色：D 大调五声音阶（MIDI 62..110）上的水晶竖琴、FM 电钢、气垫、星尘、滤波噪声、正弦低频，
   多个音叠在一起不会打架。
   链路：voices -> master -> duck -> glue 压缩 -> limiter -> trim -> 软削波 -> 输出；
   另接一路 1.2s 小房间混响（highpass 320Hz，wet 0.3）。
   没有任何 AudioContext 时整个模块退化为空实现；出声必须排在用户手势之后。 */
(function (w) {
  'use strict';

  var doc = w.document || null;
  var AC = null, master = null, duck = null, verbIn = null, verbOut = null, noiseBuf = null, glassWave = null;
  var tear = null;            // 撕封条正在响的节点
  var voiceList = [];         // [start, end]：预算用
  var liveVoices = [];        // [source, end]：hush 时用来掐掉
  var gestured = false, bound = false, rebuildAfterReturn = false;
  var impulse = null, suspendTimer;

  var MASTER_LEVEL = 0.8, TRIM_LEVEL = 0.9, VERB_WET = 0.3;
  var MAX_SFX_VOICES = 72;    // 已有这么多声在响时，本次 sfx 整个跳过
  var HARD_VOICES = 120;      // 单个音色再加声的硬上限
  var QUIET_VOICES = 110;     // 超过这么多声时，音量很小的装饰音省掉
  var PING_VOICES = 90;       // 星尘颗粒上限
  var GLASS_VOICES = 60;      // 低于这么多声时才给竖琴加泛音

  /* ---------- 开关存档（window.Core.store） ---------- */
  var STORE_KEY = 'game-sound.json';
  var enabled = true;

  function loadFlag() {
    try {
      var core = w.Core;
      if (core && core.store && typeof core.store.get === 'function') {
        var s = core.store.get(STORE_KEY, { on: true });
        if (s && typeof s.on === 'boolean') enabled = s.on;
      }
    } catch (e) { /* 存档读不到就按默认开 */ }
  }

  function saveFlag() {
    try {
      var core = w.Core;
      if (core && core.store && typeof core.store.set === 'function') core.store.set(STORE_KEY, { on: enabled });
    } catch (e) { /* 写不进去也不影响本次运行 */ }
  }

  /* ---------- 基础工具 ---------- */
  function ctor() { return w.AudioContext || w.webkitAudioContext || null; }
  var supported = !!ctor() && !!doc;

  function hz(n) { return 440 * Math.pow(2, (n - 69) / 12); }

  function normTier(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    n = Math.round(n);
    return n < 0 ? 0 : (n > 4 ? 4 : n);
  }

  function clamp01(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    return n < 0 ? 0 : (n > 1 ? 1 : n);
  }

  // 取消后续自动化，并尽量停在当前值上（Chrome 有 cancelAndHoldAtTime）
  function hold(param, t) {
    try {
      if (param.cancelAndHoldAtTime) { param.cancelAndHoldAtTime(t); return; }
    } catch (e) { /* 落到下面 */ }
    try { param.cancelScheduledValues(t); } catch (e2) { /* 忽略 */ }
  }

  function track(source, end) {
    liveVoices.push([source, end]);
    if (liveVoices.length > 320) {
      var now = AC.currentTime, i = 0, k;
      for (k = 0; k < liveVoices.length; k++) if (liveVoices[k][1] > now) liveVoices[i++] = liveVoices[k];
      liveVoices.length = i;
    }
  }

  function addVoice(start, end) {
    voiceList.push([start, end]);
    if (voiceList.length > 400) {
      var now = AC.currentTime, i = 0, k, v;
      for (k = 0; k < voiceList.length; k++) { v = voiceList[k]; if (v[1] > now) voiceList[i++] = v; }
      voiceList.length = i;
    }
  }

  // 这一声前后一小段里，有多少声在响
  function voicesAt(t) {
    var c = 0, i, v, horizon = t + 0.3;
    for (i = 0; i < voiceList.length; i++) {
      v = voiceList[i];
      if (v[1] > t && v[0] < horizon) c++;
    }
    return c;
  }

  /* ---------- 上下文 ---------- */
  // 一条温和的天花板：0.75 以下直走，之后朝 0.93 收圆，永远碰不到 0 dBFS
  function softClipCurve() {
    var n = 4096, curve = new Float32Array(n), i, x, a;
    for (i = 0; i < n; i++) {
      x = i / (n - 1) * 2 - 1; a = Math.abs(x);
      curve[i] = (x < 0 ? -1 : 1) * (a < 0.75 ? a : 0.75 + 0.23 * Math.tanh((a - 0.75) / 0.23));
    }
    return curve;
  }

  function resetAudioContext() {
    var previous = AC;
    w.clearTimeout(suspendTimer);
    impulse = null;
    if (tear) { killTear(tear); tear = null; }
    AC = null; master = null; duck = null; verbIn = null; verbOut = null; noiseBuf = null; glassWave = null;
    voiceList.length = 0; liveVoices.length = 0;
    if (previous && previous.state !== 'closed') {
      try { var p = previous.close(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* 忽略 */ }
    }
  }

  function resumeCtx() {
    if (!AC || !enabled || (doc && doc.hidden) || AC.state === 'closed' || AC.state === 'running') return;
    try { var p = AC.resume(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* 忽略 */ }
  }

  function build() {
    var A = ctor();
    if (!A) { supported = false; return; }
    AC = new A();
    // voices -> master -> duck（落点前那口气）-> glue -> limiter -> trim -> 软削波 -> 输出
    var glue = AC.createDynamicsCompressor();
    glue.threshold.value = -18; glue.knee.value = 10; glue.ratio.value = 3; glue.attack.value = 0.004; glue.release.value = 0.18;
    var limit = AC.createDynamicsCompressor();
    limit.threshold.value = -8; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.001; limit.release.value = 0.12;
    var trim = AC.createGain(); trim.gain.value = TRIM_LEVEL;
    var clip = AC.createWaveShaper(); clip.curve = softClipCurve(); clip.oversample = '2x';
    master = AC.createGain(); master.gain.value = MASTER_LEVEL;
    duck = AC.createGain();
    master.connect(duck); duck.connect(glue); glue.connect(limit); limit.connect(trim); trim.connect(clip); clip.connect(AC.destination);

    // 一间短而亮的小房间（约 1.2s），低频不进混响
    var rate = AC.sampleRate, len = Math.floor(rate * 1.2), pre = Math.floor(rate * 0.012);
    var ir = AC.createBuffer(2, len, rate), c, i, k;
    for (c = 0; c < 2; c++) {
      var d = ir.getChannelData(c);
      for (i = pre; i < len; i++) {
        k = i - pre;
        d[i] = (Math.random() * 2 - 1) * Math.exp(-k / (rate * 0.2)) * (k < 220 ? k / 220 : 1);
      }
    }
    impulse = ir;
    attachRoom();

    var n = AC.sampleRate * 2;
    noiseBuf = AC.createBuffer(1, n, AC.sampleRate);
    var nd = noiseBuf.getChannelData(0);
    for (i = 0; i < n; i++) nd[i] = Math.random() * 2 - 1;

    // 竖琴的高次泛音（2..5 次）单独一个玻璃质感的振荡器，叠在纯基频旁边
    glassWave = null;
    if (AC.createPeriodicWave) {
      try { glassWave = AC.createPeriodicWave(new Float32Array(6), new Float32Array([0, 0, 1, 0.42, 0.17, 0.07])); } catch (e) { glassWave = null; }
    }
  }

  function attachRoom() {
    var room = AC.createConvolver(); room.buffer = impulse;
    verbIn = AC.createBiquadFilter(); verbIn.type = 'highpass'; verbIn.frequency.value = 320;
    verbOut = AC.createGain(); verbOut.gain.value = VERB_WET;
    verbIn.connect(room); room.connect(verbOut); verbOut.connect(master);
  }

  function gestureSeen() {
    if (gestured) return true;
    try {
      var ua = w.navigator && w.navigator.userActivation;
      if (ua && ua.hasBeenActive) { gestured = true; return true; }
    } catch (e) { /* 忽略 */ }
    return false;
  }

  // 拿得到可用的上下文才算数：没开关、页面在后台、还没被手势解锁，一律不出声
  function audio() {
    if (!supported || !enabled || (doc && doc.hidden)) return null;
    if (!gestureSeen()) return null;
    if (AC && (AC.state === 'closed' || AC.state === 'interrupted')) resetAudioContext();
    try {
      if (!AC) build();
      if (!AC) return null;
      resumeCtx();
      return AC;
    } catch (e) { return null; }
  }

  /* ---------- 路由 ---------- */
  function route(node, wet) {
    node.connect(master);
    if (wet > 0) { var send = AC.createGain(); send.gain.value = wet; node.connect(send); send.connect(verbIn); }
  }

  // 一声出去的门口：浏览器支持就做声像，再送进房间
  function voiceOut(wet, pan) {
    var gain = AC.createGain();
    if (pan && AC.createStereoPanner) {
      var panner = AC.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      gain.connect(panner); route(panner, wet);
    } else route(gain, wet);
    return gain;
  }

  function run(source, t, end) { source.start(t); source.stop(end); track(source, end); }

  function shape(gain, t, attack, decay, volume) {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  /* ---------- 音色 ---------- */
  // 水晶竖琴 / 八音盒：纯而长的基频，加一层很快消失的玻璃泛音
  function harp(note, t, decay, volume, wet, pan) {
    if (wet === undefined) wet = 0.35;
    if (pan === undefined) pan = 0;
    var busy = voicesAt(t), freq = hz(note);
    if (busy >= HARD_VOICES) return;
    if (busy >= QUIET_VOICES && volume < 0.05) return;
    var end = t + decay + 0.05, out = voiceOut(wet, pan);
    addVoice(t, end);
    var osc = AC.createOscillator(), gain = AC.createGain();
    osc.type = 'sine'; osc.frequency.value = freq;
    shape(gain, t, 0.002, decay, volume);
    osc.connect(gain); gain.connect(out); run(osc, t, end);
    if (glassWave && busy < GLASS_VOICES && freq < 3200) {
      var ring = Math.min(decay * 0.35, 0.5), glass = AC.createOscillator(), gg = AC.createGain();
      addVoice(t, t + ring + 0.05);
      glass.setPeriodicWave(glassWave); glass.frequency.value = freq;
      shape(gg, t, 0.001, ring, volume * 0.5);
      glass.connect(gg); gg.connect(out); run(glass, t, t + ring + 0.05);
    }
  }

  // 柔和的 FM 电钢：正弦载波，用自己的音高做调制，咬劲三分之一秒内退掉
  function ep(note, t, decay, volume, wet, pan) {
    if (wet === undefined) wet = 0.3;
    if (pan === undefined) pan = 0;
    var busy = voicesAt(t);
    if (busy >= HARD_VOICES) return;
    if (busy >= QUIET_VOICES && volume < 0.05) return;
    var freq = hz(note), end = t + decay + 0.05;
    addVoice(t, end);
    var carrier = AC.createOscillator(), mod = AC.createOscillator(), depth = AC.createGain(), gain = AC.createGain();
    carrier.frequency.value = freq; mod.frequency.value = freq;
    depth.gain.setValueAtTime(freq * 1.5, t);
    depth.gain.exponentialRampToValueAtTime(freq * 0.15, t + 0.35);
    mod.connect(depth); depth.connect(carrier.frequency);
    shape(gain, t, 0.004, decay, volume);
    carrier.connect(gain); gain.connect(voiceOut(wet, pan));
    run(carrier, t, end); run(mod, t, end);
  }

  // 一粒星尘：很小的玻璃轻响，位置很高
  function ping(note, t, decay, volume, wet, pan) {
    if (wet === undefined) wet = 0.5;
    if (pan === undefined) pan = 0;
    if (voicesAt(t) >= PING_VOICES) return;
    var end = t + decay + 0.03;
    addVoice(t, end);
    var osc = AC.createOscillator(), gain = AC.createGain();
    osc.type = 'sine'; osc.frequency.value = hz(note);
    shape(gain, t, 0.001, decay, volume);
    osc.connect(gain); gain.connect(voiceOut(wet, pan)); run(osc, t, end);
  }

  // D 大调五声音阶：随手抓一把都和谐
  var PENTA = [];
  (function () {
    var n, set = [2, 4, 6, 9, 11];
    for (n = 62; n <= 110; n++) if (set.indexOf(n % 12) >= 0) PENTA.push(n);
  })();

  function pickNote(list) { return list[Math.floor(Math.random() * list.length)]; }

  function sparkles(t, count, span, volume, opt) {
    opt = opt || {};
    var low = opt.low === undefined ? 86 : opt.low;
    var high = opt.high === undefined ? 105 : opt.high;
    var decay = opt.decay === undefined ? 0.2 : opt.decay;
    var wet = opt.wet === undefined ? 0.5 : opt.wet;
    var notes = PENTA.filter(function (n) { return n >= low && n <= high; });
    if (!notes.length) notes = PENTA;
    for (var i = 0; i < count; i++) {
      ping(pickNote(notes), t + Math.random() * span, decay * (0.45 + Math.random() * 0.55),
        volume * (0.55 + Math.random() * 0.45), wet, Math.random() * 1.6 - 0.8);
    }
  }

  // 气垫：左右各一排失谐锯齿波，压在柔和的低通下面
  function pad(notes, t, duration, volume, attack, cutoff) {
    if (attack === undefined) attack = duration * 0.3;
    if (cutoff === undefined) cutoff = 2600;
    if (voicesAt(t) >= HARD_VOICES) return;
    var end = t + duration + 0.05, sides = [[-9, -0.45], [9, 0.45]], s, i;
    addVoice(t, end);
    for (s = 0; s < sides.length; s++) {
      var cents = sides[s][0], pan = sides[s][1];
      var filter = AC.createBiquadFilter(), gain = AC.createGain();
      filter.type = 'lowpass'; filter.frequency.value = cutoff; filter.Q.value = 0.3;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(volume, t + Math.min(attack, duration * 0.8));
      gain.gain.linearRampToValueAtTime(0, t + duration);
      filter.connect(gain); gain.connect(voiceOut(0.45, pan));
      for (i = 0; i < notes.length; i++) {
        var osc = AC.createOscillator();
        osc.type = 'sawtooth'; osc.frequency.value = hz(notes[i]); osc.detune.value = cents;
        osc.connect(filter); run(osc, t, end);
      }
    }
  }

  function hiss(t, duration, volume, opt) {
    opt = opt || {};
    var type = opt.type || 'bandpass';
    var f0 = opt.f0 === undefined ? 2000 : opt.f0;
    var f1 = opt.f1 === undefined ? f0 : opt.f1;
    var q = opt.q === undefined ? 1 : opt.q;
    var attack = opt.attack === undefined ? 0.008 : opt.attack;
    var wet = opt.wet === undefined ? 0.12 : opt.wet;
    var pan = opt.pan || 0;
    if (voicesAt(t) >= HARD_VOICES) return;
    var src = AC.createBufferSource(), filter = AC.createBiquadFilter(), gain = AC.createGain();
    src.buffer = noiseBuf; filter.type = type; filter.Q.value = q;
    filter.frequency.setValueAtTime(f0, t);
    filter.frequency.exponentialRampToValueAtTime(f1, t + duration);
    shape(gain, t, attack, Math.max(0.01, duration - attack), volume);
    src.connect(filter); filter.connect(gain);
    if (pan && AC.createStereoPanner) {
      var p = AC.createStereoPanner(); p.pan.value = pan; gain.connect(p); route(p, wet);
    } else route(gain, wet);
    var offset = Math.random() * 1.2, len = duration + 0.1;
    src.start(t, offset, len);
    track(src, t + Math.min(len, noiseBuf.duration - offset));
    addVoice(t, t + duration + 0.05);
  }

  function thump(t, f0, f1, duration, volume) {
    if (voicesAt(t) >= HARD_VOICES) return;
    var osc = AC.createOscillator(), gain = AC.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + duration);
    shape(gain, t, 0.005, duration, volume);
    osc.connect(gain); gain.connect(master); run(osc, t, t + duration + 0.1);
    addVoice(t, t + duration + 0.1);
  }

  function tone(type, f0, f1, t, duration, volume, wet, attack) {
    if (wet === undefined) wet = 0.2;
    if (attack === undefined) attack = 0.01;
    if (voicesAt(t) >= HARD_VOICES) return;
    var osc = AC.createOscillator(), gain = AC.createGain(), filter = AC.createBiquadFilter();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + duration);
    filter.type = 'lowpass'; filter.frequency.setValueAtTime(Math.max(f0, f1) * 3, t);
    shape(gain, t, attack, Math.max(0.02, duration - attack), volume);
    osc.connect(filter); filter.connect(gain); route(gain, wet); run(osc, t, t + duration + 0.1);
    addVoice(t, t + duration + 0.1);
  }

  // 大和弦下面一条撑住的正弦低音
  function bass(note, t, duration, volume) {
    if (voicesAt(t) >= HARD_VOICES) return;
    var osc = AC.createOscillator(), gain = AC.createGain();
    osc.type = 'sine'; osc.frequency.value = hz(note);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.02);
    gain.gain.setTargetAtTime(0, t + 0.02, duration / 4);
    osc.connect(gain); gain.connect(master); run(osc, t, t + duration);
    addVoice(t, t + duration);
  }

  function strum(notes, t, step, decay, volume, voice, wet) {
    if (voice === undefined) voice = harp;
    if (wet === undefined) wet = 0.4;
    for (var i = 0; i < notes.length; i++) {
      voice(notes[i], t + i * step, decay, volume, wet, notes.length > 1 ? (i / (notes.length - 1)) * 1.2 - 0.6 : 0);
    }
  }

  // MIDI 音。和弦：I = Dmaj9，IV = Gmaj9，V = Aadd9，iii = F#m7，vi = Bm9
  var CHORD = {
    I: { root: 38, pad: [50, 57, 64, 66, 69, 73], keys: [62, 66, 69, 73, 76], up: [74, 76, 78, 81, 85, 86, 88, 90, 93] },
    IV: { root: 43, pad: [55, 62, 66, 69, 71], keys: [62, 67, 71, 74, 78], up: [74, 78, 79, 83, 86, 90, 91, 95] },
    V: { root: 45, pad: [57, 64, 69, 71, 73], keys: [64, 69, 71, 73, 76], up: [73, 76, 81, 83, 85, 88, 93, 95] },
    iii: { root: 42, pad: [54, 61, 64, 69], keys: [61, 64, 66, 69, 73], up: [73, 76, 78, 81, 85, 88, 90, 93] },
    vi: { root: 47, pad: [59, 66, 69, 73, 74], keys: [62, 66, 69, 71, 73], up: [71, 74, 78, 81, 83, 86, 90, 93] }
  };

  // 落点前那口气：所有声音连房间一起收掉，落点之后再慢慢放回来
  function breath(from, to) {
    var all = duck.gain, room = verbOut.gain, params = [all, room], i, param;
    for (i = 0; i < params.length; i++) {
      param = params[i];
      hold(param, from - 0.03);
      param.setValueAtTime(param === all ? 1 : VERB_WET, from - 0.03);
      param.linearRampToValueAtTime(0, from);
    }
    all.setValueAtTime(0, to - 0.006); all.linearRampToValueAtTime(1, to);
    room.setValueAtTime(0, to); room.linearRampToValueAtTime(VERB_WET, to + 0.35);
  }

  /* ---------- 收声 ---------- */
  function stopSources(nodes, at) {
    for (var i = 0; i < nodes.sources.length; i++) {
      try { nodes.sources[i].stop(at); } catch (e) { /* 已经停了 */ }
    }
  }

  function killTear(nodes) {
    for (var i = 0; i < nodes.sources.length; i++) {
      try { nodes.sources[i].stop(); } catch (e) { /* 忽略 */ }
      try { nodes.sources[i].disconnect(); } catch (e2) { /* 忽略 */ }
    }
    try { nodes.gain.disconnect(); } catch (e3) { /* 忽略 */ }
    try { nodes.ring.disconnect(); } catch (e4) { /* 忽略 */ }
  }

  function retire(node, ms) {
    try { w.setTimeout(function () { try { node.disconnect(); } catch (e) { /* 忽略 */ } }, ms); } catch (e2) { /* 忽略 */ }
  }

  // 把正在响的（含已经排好队还没响的）全部淡出。
  // 换一个全新的 master：老声音走老节点淡掉，之后新来的声音接新节点，不会被这次淡出连累。
  function fadeAll(seconds) {
    if (!AC || !master || AC.state === 'closed') return;
    try {
      var now = AC.currentTime, end = now + (seconds || 0.2), i, v;
      var old = master, p = old.gain;
      var fresh = AC.createGain();
      fresh.gain.value = MASTER_LEVEL;
      fresh.connect(duck);
      master = fresh;
      // Keep the old reverb on the fading bus. A quick unmute must not bring it back.
      attachRoom();
      duck.gain.cancelScheduledValues(now);
      duck.gain.setValueAtTime(1, now);
      hold(p, now);
      p.setValueAtTime(p.value, now);
      p.linearRampToValueAtTime(0, end);
      var list = liveVoices.splice(0);
      for (i = 0; i < list.length; i++) {
        v = list[i];
        if (v[1] > end) { try { v[0].stop(end); } catch (e2) { /* 忽略 */ } }
      }
      voiceList.length = 0;
      retire(old, Math.ceil(((seconds || 0.2) + 0.3) * 1000) + 60);
    } catch (e) { /* 忽略 */ }
  }

  /* ---------- 事件表 ---------- */
  var TEAR_TOP = [74, 78, 81, 86, 93];
  var TEAR_LEVEL = [0.018, 0.024, 0.03, 0.038, 0.046];

  // 撕封条时跟着往上爬的玻璃音：包里最好的卡越好，爬得越高越亮
  function resonance(t, duration, tier) {
    var top = hz(TEAR_TOP[tier]);
    var voices = tier >= 2 ? [[1, 1, -0.25], [2, 0.3, 0.25], [1.5, 0.45, 0]] : (tier >= 1 ? [[1, 1, -0.25], [2, 0.3, 0.25]] : [[1, 1, -0.25]]);
    for (var i = 0; i < voices.length; i++) {
      var mult = voices[i][0], level = voices[i][1], pan = voices[i][2];
      var osc = AC.createOscillator(), gain = AC.createGain(), end = t + duration + 0.2;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(top * mult / 2, t);
      osc.frequency.exponentialRampToValueAtTime(top * mult, t + duration);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(TEAR_LEVEL[tier] * level, t + duration * 0.92);
      gain.gain.exponentialRampToValueAtTime(0.0001, end - 0.02);
      osc.connect(gain); gain.connect(voiceOut(0.4, pan)); run(osc, t, end);
      addVoice(t, end);
    }
    if (tier >= 3) sparkles(t + duration * 0.55, tier * 3, duration * 0.45, 0.016, { low: TEAR_TOP[tier], high: TEAR_TOP[tier] + 12, decay: 0.14 });
  }

  function play(kind, tier) {
    var ctx = audio();
    if (!ctx) return;
    var lv = normTier(tier);
    var t = ctx.currentTime + 0.015;
    if (voicesAt(t) >= MAX_SFX_VOICES) return;   // 预算满了：这一声整个跳过
    var i, n, at, notes, step, home, chord, wave, grand, chordAt, list, up;

    switch (kind) {
      // Short, dry interface gestures. Longer tails are reserved for a result.
      case 'enter':
        hiss(t,.24,.043,{f0:480,f1:3400,attack:.04});
        ep(62,t,.29,.073,.18);
        harp(69,t+.062,.28,.055,.2);
        ping(78,t+.129,.32,.037,.26);
        break;
      case 'confirm':
        thump(t,295,126,.067,.047);
        ping(74,t,.1,.046,.09);
        ep(81,t+.05,.148,.06,.14);
        break;
      case 'cancel':
        hiss(t,.075,.03,{f0:2800,f1:650});
        ep(73,t,.095,.046,.1);
        ep(66,t+.049,.145,.052,.1);
        break;
      case 'mistake':
        tone('triangle',226,166,t,.095,.086,.055,.004);
        tone('triangle',172,125,t+.11,.15,.09,.055,.004);
        hiss(t+.11,.083,.045,{f0:990,f1:490});
        break;
      // A wooden door, with separate contact, hollow panel and room resonance.
      case 'doorKnock':
        [0,.236,.73].forEach(function(delta,k){
          var at=t+delta, gain=[1,.76,1.06][k];
          hiss(at,.041,.11*gain,{f0:1650+k*120,f1:650,attack:.002,q:.75,wet:.16});
          thump(at,211-k*8,82,.19,.2*gain);
          tone('triangle',376-k*11,306,at+.003,.104,.086*gain,.35,.003);
          tone('sine',135,118,at+.028,.257,.069*gain,.5);
        });
        break;
      case 'hallStep':
        thump(t,lv?117:129,59,.16,.125);
        hiss(t,.085,.066,{f0:680,f1:370,q:.6,attack:.004,pan:lv?.29:-.29});
        hiss(t+.073,.103,.033,{f0:1520,f1:890,q:.75,pan:lv?.23:-.23});
        break;
      case 'doorHinge':
        thump(t,370,161,.078,.108);
        hiss(t,.064,.055,{f0:2600,f1:700,q:1.2,attack:.003});
        tone('triangle',291,441,t+.048,.238,.041,.3,.042);
        tone('sine',596,803,t+.09,.216,.022,.21,.058);
        break;
      case 'doorLatch':
        thump(t,186,68,.24,.18);
        hiss(t,.084,.074,{f0:1120,f1:465});
        tone('triangle',640,448,t+.067,.063,.058,.22,.002);
        break;
      case 'fishLook':
        tone('sine',95,75,t,1.45,.074,.21,.15);
        tone('sine',101,78,t,1.28,.057,.26,.19);
        hiss(t,.41,.035,{f0:1600,f1:300,attack:.09,wet:.25});
        break;
      case 'broadcast':
        hiss(t,.225,.08,{type:'highpass',f0:1250,f1:3700,attack:.005});
        tone('sine',882,882,t+.132,.115,.051,.1,.003);
        hiss(t+.212,.105,.036,{f0:2970,f1:880});
        break;
      case 'fishCheck':
        hiss(t,.135,.063,{f0:670,f1:3150,attack:.024});
        tone('sine',650,415,t+.088,.142,.05,.27);
        break;
      case 'croak':
        [0,.31,.73].forEach(function(dt,i){
          tone('triangle',i===2?285:326,222,t+dt,.19,.065,.18);
          tone('triangle',156,124,t+dt+.045,.22,.085,.22);
        });
        break;
      case 'echo':
      case 'listen':
        tone('triangle',354,320,t,.26,.076,.21);
        tone('triangle',kind==='echo'?354:660,kind==='echo'?316:560,t+.32,.17,.067,.32);
        break;
      case 'fishEnd':
        thump(t,111,47,.55,.19);
        tone('sine',188,135,t+.07,1.42,.085,.38,.16);
        tone('triangle',197,127,t+.09,1.1,.065,.45,.25);
        hiss(t+.26,.79,.045,{f0:990,f1:310,attack:.13});
        break;
      // Dice hit the board in an uneven cascade, with faster, quieter rebounds.
      case 'dice':
        [0,.043,.091,.145,.225,.313].slice(0,lv===1?3:6).forEach(function(dt,i){
          var weight=(1-i*.116)*(i===1?.7:1);
          hiss(t+dt,.036,.081*weight,{f0:3550-i*180,f1:1430,attack:.001,pan:(i%2?.31:-.31)});
          thump(t+dt,625+i*26,187,.048,.078*weight);
        });
        break;
      case 'clash':
      case 'knockout':
        var heavy=kind==='knockout';
        hiss(t,heavy?.155:.078,heavy?.094:.064,{f0:heavy?1600:2550,f1:480,q:.58,attack:.002});
        thump(t,heavy?224:315,heavy?48:105,heavy?.29:.124,heavy?.177:.102);
        if(heavy)tone('triangle',158,65,t+.04,.27,.068,.18);
        break;
      case 'winner':
        bass(50,t,.69,.115);
        [62,69,74,78,81].forEach(function(note,j){
          harp(note,t+j*.079,.46,.068,.235);
        });
        ping(86,t+.38,.63,.06,.38);
        break;
      case 'loss':
        [65,62,57].forEach(function(note,j){ep(note,t+j*.144,.51,.08,.28);});
        bass(45,t+.27,.69,.096);
        break;
      case 'tick':
        ping(93, t, 0.05, 0.045, 0.12);
        hiss(t, 0.015, 0.025, { type: 'highpass', f0: 5000 });
        break;

      case 'nav':
        hiss(t, 0.07, 0.025, { f0: 900, f1: 2600, q: 0.8 });
        ep(81, t, 0.13, 0.03, 0.12);
        break;

      case 'cell':
        step = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21][lv % 10];
        harp(81 + step, t, 0.22, 0.032, 0.25);
        ping(93 + step, t, 0.08, 0.008, 0.3);
        break;

      case 'fav':
        harp(86, t, 0.28, 0.05, 0.3, -0.2);
        harp(93, t + 0.09, 0.45, 0.05, 0.35, 0.2);
        ping(100, t + 0.12, 0.12, 0.012, 0.5, 0.4);
        break;

      case 'unfav':
        harp(81, t, 0.12, 0.03, 0.2);
        harp(76, t + 0.06, 0.14, 0.022, 0.2);
        break;

      case 'claim': // 一包卡落到手里：软软一声闷响、纸的唰声、三个上行的叮、一撮闪光
        thump(t, 170, 70, 0.2, 0.28);
        hiss(t, 0.2, 0.05, { f0: 900, f1: 5200, q: 0.8 });
        harp(81, t + 0.05, 0.3, 0.05, 0.3, -0.3);
        harp(86, t + 0.14, 0.34, 0.05, 0.3, 0);
        harp(90, t + 0.23, 0.7, 0.055, 0.35, 0.3);
        ping(100, t + 0.25, 0.5, 0.018, 0.5, 0.5);
        break;

      case 'flip':
        hiss(t, 0.18, 0.05, { f0: 600, f1: 2600, q: 0.8, attack: 0.06 });
        hiss(t + 0.34, 0.18, 0.04, { f0: 2600, f1: 700, q: 0.8, attack: 0.03 });
        ping(93, t + 0.34, 0.05, 0.01, 0.3);
        break;

      case 'sheet':
        hiss(t, 0.12, 0.045, { type: 'lowpass', f0: 1200, f1: 350 });
        harp(81, t, 0.18, 0.03, 0.25);
        break;

      case 'pop':
        hiss(t, 0.07, 0.08, { type: 'lowpass', f0: 5200, f1: 900 });
        thump(t, 240, 110, 0.07, 0.1);
        break;

      case 'charge': // 长按蓄力：一次上升音
        tone('sawtooth', 82, 660, t, 0.72, 0.06, 0.25, 0.5);
        tone('sine', 164, 1320, t, 0.72, 0.05, 0.3, 0.55);
        hiss(t, 0.72, 0.08, { type: 'highpass', f0: 900, f1: 8000, attack: 0.6, wet: 0.3 });
        PENTA.filter(function (x) { return x >= 74; }).slice(0, 9).forEach(function (x, k) {
          harp(x, t + 0.08 + k * 0.07, 0.2, 0.02 + 0.004 * k);
        });
        break;

      case 'burst': // 开包爆破：软低频一炸、一阵风、一团随稀有度变高的星尘
        thump(t, 120, 40, 0.45, 0.36 + lv * 0.03);
        hiss(t, 0.42, 0.1, { type: 'highpass', f0: 600, f1: 8000, attack: 0.02, wet: 0.3 });
        hiss(t, 0.2, 0.08, { type: 'lowpass', f0: 3000, f1: 300 });
        sparkles(t + 0.03, 4 + lv * 3, 0.4, 0.02, { low: 81 + lv * 3, high: 100 + lv * 2, decay: 0.25 });
        if (lv >= 2) strum([74, 78, 81, 88].map(function (x) { return x + 12; }), t + 0.02, 0.025, 0.5, 0.022 + lv * 0.004);
        break;

      case 'impact': // 重击（UR 落点）
        thump(t, 150, 30, lv >= 4 ? 1.3 : 1, lv >= 4 ? 0.65 : 0.5);
        hiss(t, 0.4, 0.14, { type: 'lowpass', f0: 7000, f1: 160, wet: 0.3 });
        hiss(t, 0.7, 0.04, { type: 'highpass', f0: 6000, f1: 11000, attack: 0.02, wet: 0.5 });
        bass(38, t, 1.5, 0.08);
        strum(CHORD.I.keys, t, 0.01, 1.5, 0.03, ep);
        [86, 90, 93].forEach(function (x) { harp(x, t, 1.55, 0.04, 0.5); });
        break;

      case 'roll': // 卡牌滚入：渐强的一串鼓点
        for (i = 0; i < 22; i++) {
          n = i / 21;
          thump(t + Math.pow(n, 0.8) * 1.5, 95 + n * 30, 48, 0.14, 0.05 + n * 0.17);
        }
        hiss(t, 1.6, 0.05, { type: 'bandpass', f0: 300, f1: 1600, q: 0.7, attack: 1.4, wet: 0.3 });
        break;

      case 'bloop': // 稀有卡之后一小口星尘
        sparkles(t, 3, 0.06, 0.022 + lv * 0.002, { low: 86 + lv * 2, high: 100 + lv * 2, decay: 0.14 });
        break;

      case 'swell': // SR 铺垫：气在 IV 上往上走，给落回 I 的卡留一口气
        hiss(t, 1.4, 0.045 + lv * 0.005, { type: 'bandpass', f0: 280, f1: 2400, q: 0.6, attack: 1, wet: 0.4 });
        pad(CHORD.IV.pad, t, 1.75, 0.013, 1.2, 2200);
        [79, 83, 86, 90].forEach(function (x, k) { harp(x, t + 0.25 + k * 0.3, 0.4, 0.022 + k * 0.004, 0.45, k * 0.3 - 0.45); });
        sparkles(t + 0.7, 5, 0.8, 0.012, { decay: 0.18 });
        break;

      case 'levelUp': // 小号角：沿 A 和弦往上跑，再回到明亮的 Dmaj9
        thump(t, 150, 48, 0.45, 0.4);
        hiss(t, 0.55, 0.03, { type: 'highpass', f0: 1800, f1: 9000, attack: 0.4, wet: 0.3 });
        pad(CHORD.V.pad, t, 0.66, 0.012, 0.25);
        [69, 73, 76, 81, 85, 88, 93].forEach(function (x, k) {
          harp(x, t + k * 0.07, k === 6 ? 0.9 : 0.32, 0.05, 0.35, k * 0.15 - 0.45);
          if (k % 2 === 0) ep(x - 12, t + k * 0.07, 0.3, 0.018, 0.25);
        });
        home = t + 0.62;
        thump(home, 120, 45, 0.4, 0.3);
        bass(38, home, 1.4, 0.07);
        pad(CHORD.I.pad, home, 1.4, 0.016, 0.06);
        strum(CHORD.I.keys, home, 0.012, 1.25, 0.026, ep, 0.3);
        [86, 90, 98].forEach(function (x) { harp(x, home, 1.3, 0.04, 0.45, (x - 90) / 12); });
        sparkles(home + 0.05, 10, 0.9, 0.018, { decay: 0.25 });
        break;

      case 'levelParty': // 升级弹窗：IV、V、回到 I 上的小曲，带星尘
        thump(t, 140, 50, 0.4, 0.35);
        thump(t + 0.98, 150, 46, 0.55, 0.45);
        pad(CHORD.IV.pad, t, 0.56, 0.013, 0.08);
        pad(CHORD.V.pad, t + 0.5, 0.52, 0.013, 0.06);
        pad(CHORD.I.pad, t + 0.98, 1.75, 0.016, 0.08);
        bass(43, t, 0.5, 0.05); bass(45, t + 0.5, 0.48, 0.05); bass(38, t + 0.98, 1.7, 0.07);
        list = [[83, 0, 0.22], [83, 0.13, 0.22], [86, 0.26, 0.45], [88, 0.52, 0.24], [85, 0.65, 0.24], [88, 0.78, 0.3], [93, 0.98, 1.4], [98, 1.1, 1.45]];
        list.forEach(function (row, k) {
          n = row[0]; at = row[1];
          var len = row[2];
          ep(n, t + at, len, k >= 6 ? 0.045 : 0.04, 0.3, (k % 3 - 1) * 0.25);
          harp(n + (k >= 6 ? 0 : 12), t + at, Math.min(len, 0.6), k >= 6 ? 0.035 : 0.022, 0.4, (1 - k % 3) * 0.25);
        });
        hiss(t + 0.7, 0.38, 0.03, { type: 'highpass', f0: 2500, f1: 9000, attack: 0.25 });
        sparkles(t + 1.05, 12, 0.8, 0.02, { decay: 0.3 });
        break;

      case 'urIntro': // 开场：快起、一口气静音、砸在宽和弦上，再一串水晶上行
        hiss(t, 0.21, 0.1, { type: 'highpass', f0: 1500, f1: 9000, attack: 0.18, wet: 0.05 });
        tone('sine', 220, 880, t, 0.21, 0.035, 0.05, 0.15);
        breath(t + 0.21, t + 0.36);
        at = t + 0.36;
        thump(at, 110, 34, 1.1, 0.7);
        bass(38, at, 1.8, 0.08);
        pad(CHORD.I.pad.concat([76]), at, 2.4, 0.017, 0.05, 3200);
        strum(CHORD.I.keys, at, 0.012, 1.8, 0.03, ep, 0.35);
        [86, 90, 93].forEach(function (x) { harp(x, at, 1.9, 0.042, 0.5, (x - 90) / 8); });
        [98, 105].forEach(function (x) { harp(x, at + 0.04, 1.2, 0.02, 0.6, x === 98 ? -0.5 : 0.5); });
        hiss(at, 1.2, 0.035, { type: 'highpass', f0: 6000, f1: 11000, attack: 0.02, wet: 0.5 });
        up = CHORD.IV.up;
        up.forEach(function (x, k) { harp(x, t + 0.62 + k * 0.052, 0.45, 0.034, 0.4, k / up.length * 1.2 - 0.6); });
        CHORD.V.up.slice().reverse().forEach(function (x, k) { harp(x, t + 1.24 + k * 0.052, 0.45, 0.03, 0.4, 0.6 - k / up.length * 1.2); });
        hiss(t + 1.5, 0.6, 0.06, { type: 'highpass', f0: 1200, f1: 9500, attack: 0.52, wet: 0.3 });
        sparkles(t + 1.5, 8, 0.9, 0.014, { decay: 0.2 });
        break;

      case 'urBuild': // 蓄势约 2 秒：IV、V、vi 三波一波比一波近，落点前留一口气
        var stop = t + 1.85, waves = [[0, 'IV'], [0.75, 'V'], [1.35, 'vi']];
        waves.forEach(function (row, k) {
          var w0 = row[0];
          var name = row[1];
          var on = t + w0, next = k < 2 ? t + waves[k + 1][0] + 0.06 : stop;
          chord = CHORD[name];
          hiss(on, Math.min(0.45, next - on), 0.04 + k * 0.025, { type: 'bandpass', f0: 300, f1: 2600 + k * 1200, q: 0.6, attack: 0.4, wet: 0.15 });
          thump(on + 0.45, 95 + k * 10, 40, k < 2 ? 0.55 : 0.05, 0.4 + k * 0.12);
          pad(chord.pad, on, next - on, 0.012 + k * 0.004, Math.min(0.3, (next - on) * 0.5), 2000 + k * 600);
          chord.up.slice(0, 5 + k).forEach(function (x, j) {
            var when = on + 0.05 + j * (0.07 - k * 0.012);
            harp(x, when, Math.max(0.05, Math.min(0.6, stop - when - 0.06)), 0.035 + k * 0.006, 0.25, j * 0.2 - 0.5);
          });
        });
        // 最后一小段：越来越紧的噪声滚奏，收进那口气里
        for (i = 0; i < 10; i++) {
          at = t + 1.35 + (1 - Math.pow(1 - i / 10, 1.6)) * 0.45;
          hiss(at, 0.03, 0.03 + i * 0.006, { type: 'highpass', f0: 3000, f1: 6000, wet: 0.05 });
        }
        hiss(t, 1.85, 0.07, { type: 'highpass', f0: 800, f1: 9000, attack: 1.75, wet: 0.15 });
        tone('sine', 73.4, 146.8, t, 1.84, 0.05, 0.1, 1.7);
        breath(stop, t + 1.985);
        thump(t + 2.25, 100, 40, 0.8, 0.45); // 落点之后的律动沿用原来的拍子
        break;

      case 'urDrop': // 大字落下：超低频一路下坠，宽而亮的和弦，高处的水晶，再是 IV-V-iii-vi 四波跑句
        thump(t, 90, 28, 1.8, 1.05);
        thump(t + 0.02, 60, 28, 1.6, 0.55);
        bass(38, t, 1.4, 0.09);
        hiss(t, 1.8, 0.045, { type: 'highpass', f0: 6000, f1: 12000, attack: 0.02, wet: 0.6 });
        hiss(t, 0.9, 0.08, { type: 'lowpass', f0: 9000, f1: 400, wet: 0.4 });
        pad(CHORD.I.pad.concat([76, 81]), t, 1.15, 0.02, 0.04, 3600);
        strum(CHORD.I.keys, t, 0.01, 1.6, 0.034, ep, 0.35);
        [86, 90, 93].forEach(function (x) { harp(x, t, 1.8, 0.045, 0.5, (x - 90) / 8); });
        [[98, -0.6], [100, 0.6], [105, 0]].forEach(function (row) { harp(row[0], t + 0.03, 1.4, 0.022, 0.6, row[1]); });
        sparkles(t + 0.05, 18, 1.1, 0.016, { low: 93, high: 110, decay: 0.22 });
        PENTA.filter(function (x) { return x >= 74 && x <= 98; }).reverse().forEach(function (x, k) {
          harp(x, t + 0.15 + k * 0.06, 0.7, 0.032, 0.45, 0.6 - k * 0.12);
        });
        ['IV', 'V', 'iii', 'vi'].forEach(function (name, k) {
          var when = t + 0.9 + k * 0.95, ch = CHORD[name], len = k < 3 ? 1.1 : 0.8;
          pad(ch.pad, when, len, 0.014 + k * 0.002, 0.12, 2800);
          bass(ch.root, when, len, 0.05);
          hiss(when, 0.9, 0.025 + k * 0.008, { type: 'bandpass', f0: 400, f1: 3600, q: 0.6, attack: 0.45, wet: 0.4 });
          ch.up.forEach(function (x, j) { harp(x, when + j * 0.045, 0.55, 0.026 + k * 0.003, 0.45, j * 0.15 - 0.55); });
          ch.up.slice().reverse().forEach(function (x, j) { harp(x, when + 0.5 + j * 0.04, 0.45, 0.02, 0.45, 0.55 - j * 0.15); });
          thump(when + 0.42, 100, 42, 0.6, 0.35);
        });
        break;

      case 'urShimmer': // 箔皮碎成往下掉的星尘
        notes = PENTA.filter(function (x) { return x >= 86 && x <= 108; });
        for (i = 0; i < 30; i++) {
          n = i / 30;
          var idx = Math.max(0, Math.min(notes.length - 1, Math.round((1 - n) * (notes.length - 1) + (Math.random() - 0.5) * 4)));
          ping(notes[idx], t + n * 1.25 + Math.random() * 0.05, 0.08 + Math.random() * 0.12, 0.016, 0.6, Math.random() * 1.6 - 0.8);
        }
        hiss(t, 1.3, 0.035, { type: 'highpass', f0: 5000, f1: 11000, attack: 0.3, wet: 0.6 });
        break;

      case 'urLand': // 卡牌落定：回到宽的 Dmaj9，上面一层水晶，星尘慢慢散开
        thump(t, 110, 36, 1, 0.7);
        bass(38, t, 2.4, 0.08);
        pad(CHORD.I.pad.concat([76]), t, 3.15, 0.018, 0.05, 3200);
        strum([62, 66, 69, 73, 76, 81], t, 0.03, 2.2, 0.03, ep, 0.35);
        strum([74, 78, 81, 85, 88, 93], t, 0.03, 2.4, 0.035, harp, 0.5);
        [[98, -0.5], [105, 0.5]].forEach(function (row) { harp(row[0], t + 0.2, 1.6, 0.022, 0.6, row[1]); });
        hiss(t, 1.4, 0.04, { type: 'highpass', f0: 6000, f1: 11000, attack: 0.01, wet: 0.6 });
        sparkles(t + 0.3, 14, 2.2, 0.016, { decay: 0.3 });
        break;

      case 'reveal': // 揭晓：tier 0..4 五套音色，越高越华丽
        if (lv === 0) { // N：一个轻轻的八音盒音，每次不一样
          n = pickNote([81, 83, 86, 88, 90]);
          harp(n, t, 0.3, 0.045, 0.25, Math.random() * 0.6 - 0.3);
          ping(n + 12, t, 0.08, 0.008, 0.3);
          hiss(t, 0.03, 0.012, { type: 'highpass', f0: 5000 });
        } else if (lv === 1) { // R：一串带 add9 的快琶音
          notes = pickNote([[74, 78, 81, 88], [79, 83, 86, 90], [76, 81, 83, 88]]);
          strum(notes, t, 0.085, 0.5, 0.05, harp, 0.35);
          ep(notes[0] - 12, t, 0.55, 0.02, 0.25);
          ep(notes[3], t + 0.255, 0.55, 0.018, 0.3);
          sparkles(t + 0.3, 3, 0.25, 0.012, { decay: 0.15 });
        } else if (lv === 2) { // SR：回到 I，明亮的竖琴琶音、一对电钢、一点星尘
          thump(t, 110, 45, 0.4, 0.25);
          bass(38, t, 1.6, 0.05);
          pad(CHORD.I.pad.slice(1), t, 2.45, 0.012, 0.15);
          strum([74, 78, 81, 85, 88, 93], t, 0.07, 1, 0.055, harp, 0.4);
          ep(86, t + 0.5, 1.2, 0.035, 0.3, -0.3);
          ep(90, t + 0.5, 1.2, 0.03, 0.3, 0.3);
          hiss(t + 0.1, 1.4, 0.018, { type: 'highpass', f0: 6000, f1: 10000, attack: 0.4, wet: 0.5 });
          sparkles(t + 0.5, 6, 1.1, 0.016, { decay: 0.22 });
        } else { // SSR / UR：低频托着一串上行竖琴，宽而亮的和弦，上面再叠水晶和弦
          grand = lv === 4;
          chordAt = t + (grand ? 0.6 : 0.48);
          thump(t, grand ? 95 : 110, 32, grand ? 1.1 : 0.8, grand ? 0.5 : 0.35);
          strum(grand ? [74, 76, 78, 81, 85, 86, 90, 93, 98] : [74, 78, 81, 85, 88, 93], t, grand ? 0.058 : 0.068, 0.9, 0.05, harp, 0.4);
          pad(CHORD.I.pad.concat([76]), t, grand ? 5 : 3.4, 0.016, 0.3, 3000);
          bass(38, chordAt, 2, 0.07);
          strum(CHORD.I.keys, chordAt, 0.012, 2.2, 0.03, ep, 0.35);
          [86, 90, 93].forEach(function (x) { harp(x, chordAt, 2.2, 0.045, 0.5, (x - 90) / 8); });
          if (grand) [[93, -0.6], [98, 0], [100, 0.6], [105, 0]].forEach(function (row) { harp(row[0], chordAt + 0.55, 2.4, 0.028, 0.6, row[1]); });
          hiss(t + 0.1, grand ? 3 : 1.8, 0.022, { type: 'highpass', f0: 7000, f1: 11000, attack: 0.4, wet: 0.5 });
          sparkles(t + 0.8, grand ? 26 : 10, grand ? 3.4 : 1.8, 0.018, { decay: 0.22 });
        }
        break;

      case 'rise': // 附带：短促的上升
        hiss(t, 0.55, 0.07, { f0: 500, f1: 5200, q: 1.2, attack: 0.4, wet: 0.3 });
        [74, 78, 81, 86].forEach(function (x, k) { harp(x, t + k * 0.11, 0.45, 0.04); });
        break;

      case 'tear': // 附带：一次性的撕封条（持续的那段用 tearStart/tearSet/tearStop）
        hiss(t, 0.72, 0.17, { f0: 1100, f1: 3600, q: 1.1, attack: 0.05 });
        for (i = 0; i < 24; i++) {
          hiss(t + Math.pow(i / 24, 0.85) * 0.7, 0.035, 0.08 + Math.random() * 0.1, { f0: 2500 + Math.random() * 4000, q: 3, pan: Math.random() * 0.8 - 0.4 });
        }
        thump(t, 160, 90, 0.12, 0.07);
        resonance(t, 0.72, lv);
        break;

      default: // 认不出的事件一律按 tick
        ping(93, t, 0.05, 0.045, 0.12);
        hiss(t, 0.015, 0.025, { type: 'highpass', f0: 5000 });
        break;
    }
  }

  /* ---------- 撕封条 ---------- */
  function tearStart(tier) {
    var ctx = audio();
    if (!ctx) return;
    var lv = normTier(tier);
    if (tear) { tear.tier = lv; return; }
    try {
      var t = ctx.currentTime + 0.01;
      var src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      src.buffer = noiseBuf; src.loop = true;
      filter.type = 'bandpass'; filter.Q.value = 1.2;
      // 起步自带一点滤波扫动：先亮后回到中段
      filter.frequency.setValueAtTime(1400, t);
      filter.frequency.linearRampToValueAtTime(2400, t + 0.5);
      filter.frequency.linearRampToValueAtTime(1800, t + 1.2);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.06, t + 0.06);
      src.connect(filter); filter.connect(gain); gain.connect(master);
      src.start(t);
      // 跟着进度往上爬的音：一个根音加它的五度，包不动之前一直是哑的
      var ring = ctx.createGain(); ring.gain.value = 0; ring.connect(voiceOut(0.4, 0));
      var tones = [1, 1.5].map(function (mult) {
        var osc = ctx.createOscillator();
        osc.type = 'sine'; osc.frequency.value = hz(TEAR_TOP[lv]) / 2 * mult;
        osc.connect(ring); osc.start(t);
        return osc;
      });
      tear = { src: src, filter: filter, gain: gain, ring: ring, tones: tones, tier: lv, sources: [src].concat(tones), lastGrain: 0, lastPing: 0 };
    } catch (e) { tear = null; }
  }

  function tearSet(progress) {
    if (!tear || !AC || AC.state === 'closed') return;
    try {
      var t = AC.currentTime, p = clamp01(progress), nodes = tear, lv = nodes.tier, i;
      nodes.gain.gain.cancelScheduledValues(t);
      nodes.gain.gain.setTargetAtTime(Math.min(0.28, 0.05 + p * 0.17), t, 0.03);
      nodes.filter.frequency.cancelScheduledValues(t);
      nodes.filter.frequency.setTargetAtTime(1500 + p * 2600, t, 0.03);
      var base = hz(TEAR_TOP[lv]) / 2 * Math.pow(2, p);
      for (i = 0; i < nodes.tones.length; i++) nodes.tones[i].frequency.setTargetAtTime(base * (i ? 1.5 : 1), t, 0.04);
      nodes.ring.gain.cancelScheduledValues(t);
      nodes.ring.gain.setTargetAtTime(TEAR_LEVEL[lv] * (0.35 + 0.65 * p), t, 0.05);
      // 纸纤维的碎响：限速，免得每帧都堆声
      if (t - nodes.lastGrain > 0.09 && Math.random() < 0.5) {
        nodes.lastGrain = t;
        hiss(t, 0.03, 0.05 + Math.random() * 0.06, { f0: 2800 + Math.random() * 3600, q: 3 });
      }
      if (lv >= 3 && t - nodes.lastPing > 0.16 && Math.random() < 0.12 * lv) {
        nodes.lastPing = t;
        var top = TEAR_TOP[lv];
        ping(pickNote(PENTA.filter(function (x) { return x >= top - 5 && x <= top + 7; })), t, 0.12, 0.014, 0.5, Math.random() * 1.2 - 0.6);
      }
    } catch (e) { /* 进度调不上也不报错 */ }
  }

  function tearStop() {
    if (!tear) return;
    var nodes = tear;
    tear = null;
    try {
      if (!AC || AC.state === 'closed') { killTear(nodes); return; }
      var t = AC.currentTime, end = t + 0.08, gs = [nodes.gain, nodes.ring], i, g;
      for (i = 0; i < gs.length; i++) {
        g = gs[i].gain;
        hold(g, t);
        g.setValueAtTime(g.value, t);
        g.linearRampToValueAtTime(0, end);   // 80ms 淡出
      }
      stopSources(nodes, end + 0.04);
    } catch (e) { killTear(nodes); }
  }

  /* ---------- 生命周期 ---------- */
  function onForeground() {
    if (!doc || doc.hidden) return;
    resumeCtx();
  }

  function onGesture(event) {
    // 合成事件不算手势：浏览器只认真实的用户操作
    if (event && event.isTrusted === false) return;
    gestured = true;
    if (!enabled || (doc && doc.hidden)) return;
    if (rebuildAfterReturn) {
      rebuildAfterReturn = false;
      if (AC) resetAudioContext();
    }
    try { audio(); } catch (e) { /* 忽略 */ }
  }

  function onVisibility() {
    if (doc.hidden) {
      hush();
      if (AC && AC.state === 'interrupted') rebuildAfterReturn = true;   // 被打断的上下文，下一次手势时换一个新的
      return;
    }
    if (AC && AC.state === 'closed') resetAudioContext();   // 已经关掉的直接丢掉，下次用时重建
    onForeground();
  }

  // 手势监听只装一次（capture + passive），保证抢在游戏自己的处理之前
  function bind() {
    if (bound || !doc || !doc.addEventListener) return;
    bound = true;
    var evs = ['pointerdown', 'touchend', 'click', 'keydown'], i;
    for (i = 0; i < evs.length; i++) {
      try { doc.addEventListener(evs[i], onGesture, { capture: true, passive: true }); }
      catch (e) { try { doc.addEventListener(evs[i], onGesture, true); } catch (e2) { /* 忽略 */ } }
    }
    try { doc.addEventListener('visibilitychange', onVisibility, false); } catch (e3) { /* 忽略 */ }
    try { w.addEventListener('pageshow', onForeground, false); } catch (e4) { /* 忽略 */ }
    try { w.addEventListener('focus', onForeground, false); } catch (e5) { /* 忽略 */ }
  }

  /* ---------- 对外 API ---------- */
  function isEnabled() { return !!enabled; }

  function setEnabled(on) {
    var next = !!on;
    if (enabled === next) return;
    w.clearTimeout(suspendTimer);
    enabled = next;
    saveFlag();
    try { w.dispatchEvent(new Event('game-sound-change')); } catch (err) {}
    try {
      if (!enabled) {
        tearStop();
        fadeAll(0.035);
        // Let stopped sources deliver 'ended' before suspending the shared context.
        if (AC) suspendTimer = w.setTimeout(function () {
          if (enabled || !AC || AC.state !== 'running') return;
          try { var p = AC.suspend(); if (p && p.catch) p.catch(function () {}); } catch (err) {}
        }, 160);
      } else if (AC && AC.state !== 'closed' && !(doc && doc.hidden)) {
        var q = AC.resume(); if (q && q.catch) q.catch(function () {});
      }
    } catch (e) { /* 忽略 */ }
  }

  function unlock() {
    gestured = true;
    bind();
    try { if (enabled && !(doc && doc.hidden)) audio(); } catch (e) { /* 忽略 */ }
  }

  function sfx(kind, tier) {
    try { play(kind, tier); } catch (e) { /* 出声失败一律静默 */ }
  }

  function hush() {
    try {
      tearStop();
      fadeAll(0.2);
    } catch (e) { /* 忽略 */ }
  }

  loadFlag();
  bind();

  // 离线采样与原有合成声共用音量、限幅、静音和后台回收。
  function playSample(buffer, offset, duration, volume, pan, rate) {
    var ctx = audio();
    if (!ctx || !buffer || voicesAt(ctx.currentTime) >= MAX_SFX_VOICES) return;
    var source = ctx.createBufferSource(), out = voiceOut(0, pan);
    source.buffer = buffer;
    source.playbackRate.value = rate;
    out.gain.value = volume;
    source.connect(out);
    var now = ctx.currentTime, end = now + duration/rate;
    source.start(now, offset, duration);
    track(source,end);
    addVoice(now,end);
  }

  w.GameSound = {
    decodeSample: function(bytes) {
      var ctx=audio();
      return ctx ? ctx.decodeAudioData(bytes) : null;
    },
    playSample: playSample,
    isEnabled: isEnabled,
    setEnabled: setEnabled,
    unlock: unlock,
    sfx: sfx,
    tearStart: tearStart,
    tearSet: tearSet,
    tearStop: tearStop,
    hush: hush
  };
})(window);
